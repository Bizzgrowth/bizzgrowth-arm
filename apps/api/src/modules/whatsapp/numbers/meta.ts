import { randomBytes } from 'node:crypto'
import {
  type MetaDiscoveredNumber,
  type MetaDiscovery,
  type MetaEmbeddedSignupInput,
  type MetaNumberConnectInput,
  NUMBER_UNAVAILABLE_MESSAGE,
  type NumberConnectResult,
  type WhatsappProvider,
} from '@inmobiliaria/contracts'
import { and, eq, isNull, ne, or } from 'drizzle-orm'
import { whatsappChannels, whatsappNumbers } from '../../../db/schema'
import { createMetaGraph, type MetaGraph } from '../../../integrations/whatsapp'
import { audit } from '../../../lib/audit'
import { AppError, errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import {
  type ChannelDeps,
  channelAad,
  getRow,
  hashSecret,
  providerHttpError,
  webhookUrlFor,
} from '../channels/shared'
import { assertNumberSlot, loadNumber, publishNumber, toRouteStatus } from './shared'

/*
 * WhatsApp Cloud API "lista para pegar" (CANALES-Y-BANDEJA.md §4.2). El admin pega el token de
 * un usuario del sistema; la API descubre las WABA y sus números (con META_APP_ID/SECRET), avisa
 * ANTES de guardar si el número ya es una bandeja de aquí (se une, sin duplicar) o de otra
 * cuenta (error genérico), registra el número si hace falta (PIN, no se guarda) y suscribe la app
 * a la WABA con la URL de webhook de esa vía. El usuario no toca el panel de webhooks de Meta.
 */

const graphOf = (deps: ChannelDeps): MetaGraph =>
  createMetaGraph({ graphVersion: deps.env.META_GRAPH_VERSION, fetch: deps.integrations.fetch })

const metaApp = (deps: ChannelDeps) =>
  deps.env.META_APP_ID && deps.env.META_APP_SECRET
    ? { id: deps.env.META_APP_ID, secret: deps.env.META_APP_SECRET }
    : null

const unavailable = () =>
  new AppError(409, 'CONFLICT', NUMBER_UNAVAILABLE_MESSAGE, { reason: 'number_unavailable' })

/** ¿Ese número / phone_number_id ya está vigente en OTRA inmobiliaria? (rol de sistema) */
async function takenElsewhere(
  deps: ChannelDeps,
  tenantId: string,
  e164: string | null,
  phoneNumberId: string,
) {
  return deps.data.withSystem(async (tx) => {
    const [route] = await tx
      .select({ id: whatsappChannels.id })
      .from(whatsappChannels)
      .where(
        and(
          eq(whatsappChannels.provider, 'meta'),
          eq(whatsappChannels.externalId, phoneNumberId),
          ne(whatsappChannels.tenantId, tenantId),
        ),
      )
    if (route) return true
    if (!e164) return false
    const [n] = await tx
      .select({ id: whatsappNumbers.id })
      .from(whatsappNumbers)
      .where(
        and(
          eq(whatsappNumbers.phoneE164, e164),
          isNull(whatsappNumbers.archivedAt),
          ne(whatsappNumbers.tenantId, tenantId),
        ),
      )
    return Boolean(n)
  })
}

/** "Pega el token": WABA y números a los que da acceso, con su disponibilidad aquí. */
export async function discoverMeta(
  deps: ChannelDeps,
  scope: Scope,
  accessToken: string,
): Promise<MetaDiscovery> {
  const app = metaApp(deps)
  if (!app) return { discovery: false, numbers: [] }
  const graph = graphOf(deps)
  let found: Awaited<ReturnType<MetaGraph['phonesOfWaba']>> = []
  try {
    for (const waba of await graph.wabasOfToken(accessToken, app)) {
      found = found.concat(await graph.phonesOfWaba(accessToken, waba))
    }
  } catch (err) {
    throw providerHttpError(err, 'WhatsApp (Meta)')
  }
  const tenantId = scope.auth.tenant.id
  const local = await scope.db.read(async (tx) => ({
    numbers: await tx.select().from(whatsappNumbers),
    routes: await tx
      .select()
      .from(whatsappChannels)
      .where(eq(whatsappChannels.channelType, 'whatsapp')),
  }))
  const out: MetaDiscoveredNumber[] = []
  for (const p of found) {
    const mine = p.phoneE164 ? local.numbers.find((n) => n.phoneE164 === p.phoneE164) : undefined
    const metaRoute = local.routes.find(
      (r) => r.provider === 'meta' && r.externalId === p.phoneNumberId,
    )
    const active = mine ? local.routes.find((r) => r.id === mine.activeChannelId) : undefined
    let availability: MetaDiscoveredNumber['availability'] = 'new'
    if (metaRoute?.status === 'connected') availability = 'connected'
    else if (mine) availability = 'joins'
    else if (await takenElsewhere(deps, tenantId, p.phoneE164, p.phoneNumberId))
      availability = 'unavailable'
    out.push({
      ...p,
      availability,
      numberId: availability === 'unavailable' ? null : (mine?.id ?? null),
      activeProvider: active ? (active.provider as WhatsappProvider) : null,
    })
  }
  return { discovery: true, numbers: out }
}

/** CONECTAR la vía de Meta (crea la bandeja o se une a la del mismo número). */
export async function connectMeta(
  deps: ChannelDeps,
  scope: Scope,
  input: MetaNumberConnectInput,
): Promise<NumberConnectResult> {
  const appSecret = input.appSecret ?? deps.env.META_APP_SECRET
  if (!appSecret) {
    throw errors.badRequest('Falta el secreto de la app de Meta (appSecret o META_APP_SECRET)')
  }
  const graph = graphOf(deps)
  let info: Awaited<ReturnType<MetaGraph['phone']>>
  try {
    info = await graph.phone(input.accessToken, input.phoneNumberId)
  } catch (err) {
    throw providerHttpError(err, 'WhatsApp (Meta)')
  }
  const e164 = info.phoneE164
  if (!e164) throw errors.badRequest('Meta no devolvió el número de ese phone_number_id')
  const tenantId = scope.auth.tenant.id
  if (await takenElsewhere(deps, tenantId, e164, input.phoneNumberId)) throw unavailable()
  if (info.needsRegistration) {
    if (!input.pin) {
      throw errors.badRequest(
        'Este número aún no está registrado en la API de WhatsApp: escribe su PIN de verificación en dos pasos (6 dígitos)',
      )
    }
    try {
      await graph.register(input.accessToken, input.phoneNumberId, input.pin)
    } catch (err) {
      throw providerHttpError(err, 'WhatsApp (Meta)')
    }
  }

  // Bandeja: la del mismo número (aunque esté archivada) o una nueva; vía de Meta reutilizada.
  const { numberId, routeId } = await scope.db.run(async (tx) => {
    const [existing] = await tx
      .select()
      .from(whatsappNumbers)
      .where(eq(whatsappNumbers.phoneE164, e164))
      .for('update')
    let n = existing
    if (!n || n.archivedAt) await assertNumberSlot(tx, tenantId)
    if (!n) {
      const [hasDefault] = await tx
        .select({ id: whatsappNumbers.id })
        .from(whatsappNumbers)
        .where(eq(whatsappNumbers.isDefault, true))
      ;[n] = await tx
        .insert(whatsappNumbers)
        .values({
          tenantId,
          phoneE164: e164,
          name: input.name ?? info.verifiedName ?? 'WhatsApp Business',
          isDefault: !hasDefault,
        })
        .returning()
    } else if (n.archivedAt) {
      ;[n] = await tx
        .update(whatsappNumbers)
        .set({ archivedAt: null })
        .where(eq(whatsappNumbers.id, n.id))
        .returning()
    }
    if (!n) throw new Error('No se pudo preparar el número')
    const [route] = await tx
      .select()
      .from(whatsappChannels)
      .where(
        and(
          eq(whatsappChannels.numberId, n.id),
          or(
            eq(whatsappChannels.provider, 'meta'),
            eq(whatsappChannels.externalId, input.phoneNumberId),
          ),
        ),
      )
    if (route) return { numberId: n.id, routeId: route.id }
    const [created] = await tx
      .insert(whatsappChannels)
      .values({
        tenantId,
        numberId: n.id,
        channelType: 'whatsapp',
        provider: 'meta',
        name: n.name,
        status: 'connecting',
      })
      .returning({ id: whatsappChannels.id })
    if (!created) throw new Error('No se pudo crear la vía')
    return { numberId: n.id, routeId: created.id }
  })

  const verifyToken = randomBytes(18).toString('hex')
  let subscribeError: string | null = null
  try {
    await graph.subscribe(input.accessToken, input.wabaId, {
      url: webhookUrlFor(deps.env, 'meta', routeId),
      verifyToken,
    })
  } catch (err) {
    // Sin la URL propia por WABA queda la URL compartida (`/webhooks/whatsapp/meta`).
    subscribeError = `No se pudo fijar el webhook en Meta: ${providerHttpError(err).message}`
  }
  const now = new Date()
  await scope.db.run(async (tx) => {
    const n = await tx.select().from(whatsappNumbers).where(eq(whatsappNumbers.id, numberId))
    const num = n[0]
    if (!num) throw errors.notFound('Número de WhatsApp')
    const active = num.activeChannelId
      ? await getRow(tx, num.activeChannelId).catch(() => null)
      : null
    const otherLive = Boolean(active && active.id !== routeId && active.status === 'connected')
    const credentials = {
      phoneNumberId: input.phoneNumberId,
      wabaId: input.wabaId,
      accessToken: input.accessToken,
      ...(input.appSecret ? { appSecret: input.appSecret } : {}),
      templateLanguage: deps.env.META_TEMPLATE_LANGUAGE,
    }
    await tx
      .update(whatsappChannels)
      .set({
        status: 'connected',
        externalId: input.phoneNumberId,
        phoneNumber: e164,
        connectedAt: now,
        qualityRating: info.qualityRating,
        lastError: subscribeError,
        qrCode: null,
        webhookSecretHash: hashSecret(verifyToken),
        credentialsEncrypted: deps.cipher.encryptJson(credentials, channelAad(tenantId, routeId)),
        updatedAt: now,
      })
      .where(eq(whatsappChannels.id, routeId))
    const takeOver = !otherLive || input.makeActive
    const [updated] = await tx
      .update(whatsappNumbers)
      .set({
        activeChannelId: takeOver ? routeId : num.activeChannelId,
        routePromptAt: takeOver ? null : now,
        ...(takeOver && otherLive ? { switchedAt: now, switchedBy: scope.auth.userId } : {}),
        lastError: null,
        updatedAt: now,
      })
      .where(eq(whatsappNumbers.id, numberId))
      .returning()
    if (updated)
      await publishNumber(tx, updated, active && active.id !== routeId ? 'joined' : 'identified')
    await audit(tx, scope, {
      action: 'whatsapp_channel.connected',
      entity: 'whatsapp_channel',
      entityId: routeId,
      diff: { provider: 'meta', numberId, onHold: !takeOver, registered: info.needsRegistration },
    })
  })
  return scope.db.read(async (tx) => ({
    number: await loadNumber(deps, tx, numberId),
    route: toRouteStatus(deps, await getRow(tx, routeId)),
  }))
}

/** Embedded Signup ("Conectar con Facebook"): canjea el código y sigue como `connectMeta`. */
export async function embeddedSignup(
  deps: ChannelDeps,
  scope: Scope,
  input: MetaEmbeddedSignupInput,
): Promise<NumberConnectResult> {
  const app = metaApp(deps)
  if (!app || !deps.env.META_WA_CONFIG_ID) {
    throw errors.notConfigured('Conectar con Facebook (META_APP_ID / META_WA_CONFIG_ID)')
  }
  let accessToken: string
  try {
    accessToken = await graphOf(deps).exchangeCode(input.code, app)
  } catch (err) {
    throw providerHttpError(err, 'WhatsApp (Meta)')
  }
  return connectMeta(deps, scope, {
    accessToken,
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    ...(input.pin ? { pin: input.pin } : {}),
    ...(input.name ? { name: input.name } : {}),
    makeActive: input.makeActive,
  })
}
