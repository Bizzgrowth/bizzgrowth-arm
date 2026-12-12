import type {
  ActiveRouteInput,
  NumberConnectResult,
  NumberCreateInput,
  NumberListQuery,
  NumberQrConnectInput,
  NumberUpdateInput,
  RouteStatus,
  WhatsappNumber,
  WhatsappOverview,
} from '@inmobiliaria/contracts'
import { and, asc, desc, eq, isNotNull, isNull, ne } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { whatsappChannels, whatsappNumbers } from '../../../db/schema'
import { providerConfigured } from '../../../integrations/whatsapp'
import { audit } from '../../../lib/audit'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { channelStatus, connectChannel } from '../channels/connection'
import { type ChannelDeps, getRow } from '../channels/shared'
import { unlinkRouteRow } from './lifecycle'
import {
  assertNumberSlot,
  getNumberRow,
  getRouteOf,
  loadNumber,
  NEW_NUMBERS_START_IN_TEST_MODE,
  numbersUsage,
  publishNumber,
  routesOf,
  toNumber,
  toRouteStatus,
  WARMUP_MS,
} from './shared'

// Bandejas (números de WhatsApp): consultar, crear por QR, conectar, elegir vía activa.

const WA = ['whatsapp'] as const

export async function overview(deps: ChannelDeps, scope: Scope): Promise<WhatsappOverview> {
  const usage = await scope.db.read((tx) => numbersUsage(tx, scope.auth.tenant.id))
  const env = deps.env
  return {
    numbersLimit: usage.limit,
    numbersUsed: usage.used,
    evolution: { configured: providerConfigured('evolution', env) },
    meta: {
      discovery: Boolean(env.META_APP_ID && env.META_APP_SECRET),
      embeddedSignup:
        env.META_APP_ID && env.META_WA_CONFIG_ID
          ? { appId: env.META_APP_ID, configId: env.META_WA_CONFIG_ID }
          : null,
    },
  }
}

export async function listNumbers(deps: ChannelDeps, scope: Scope, q: NumberListQuery) {
  return scope.db.read(async (tx) => {
    const rows = await tx
      .select()
      .from(whatsappNumbers)
      .where(
        q.archived ? isNotNull(whatsappNumbers.archivedAt) : isNull(whatsappNumbers.archivedAt),
      )
      .orderBy(desc(whatsappNumbers.isDefault), asc(whatsappNumbers.createdAt))
    const routes = await routesOf(
      tx,
      rows.map((r) => r.id),
    )
    return {
      items: rows.map((n) =>
        toNumber(
          deps,
          n,
          routes.filter((r) => r.numberId === n.id),
        ),
      ),
    }
  })
}

export async function getNumber(deps: ChannelDeps, scope: Scope, id: string) {
  return scope.db.read((tx) => loadNumber(deps, tx, id))
}

/** Quita el predeterminado de los demás números del tenant (uno solo, avisos al equipo). */
async function clearOtherDefaults(tx: Tx, keepId: string) {
  await tx
    .update(whatsappNumbers)
    .set({ isDefault: false })
    .where(and(eq(whatsappNumbers.isDefault, true), ne(whatsappNumbers.id, keepId)))
}

export async function updateNumber(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  input: NumberUpdateInput,
): Promise<WhatsappNumber> {
  return scope.db.run(async (tx) => {
    const current = await getNumberRow(tx, id, { forUpdate: true })
    if (
      current.archivedAt &&
      (input.isDefault || input.testMode !== undefined || input.newNumberProtection)
    ) {
      throw errors.invalidState('El número está archivado: vuelve a conectarlo para usarlo')
    }
    if (input.isDefault) await clearOtherDefaults(tx, id)
    const [n] = await tx
      .update(whatsappNumbers)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.isDefault ? { isDefault: true } : {}),
        ...(input.testMode !== undefined ? { testMode: input.testMode } : {}),
        ...(input.testContacts !== undefined
          ? { testContacts: [...new Set(input.testContacts)] }
          : {}),
        ...(input.newNumberProtection !== undefined
          ? {
              warmupUntil: input.newNumberProtection ? new Date(Date.now() + WARMUP_MS) : null,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(whatsappNumbers.id, id))
      .returning()
    if (n) await publishNumber(tx, n, 'updated')
    await audit(tx, scope, {
      action: 'whatsapp_number.updated',
      entity: 'whatsapp_number',
      entityId: id,
      diff: {
        ...input,
        ...(input.testContacts ? { testContacts: input.testContacts.length } : {}),
      },
    })
    return loadNumber(deps, tx, id)
  })
}

const instanceName = (slug: string, routeId: string) =>
  `inmo-${slug.slice(0, 40)}-${routeId.slice(0, 8)}`

/** Crea la vía Evolution de un número (sin conectarla). */
async function insertEvolutionRoute(tx: Tx, scope: Scope, numberId: string, name: string) {
  const [route] = await tx
    .insert(whatsappChannels)
    .values({
      tenantId: scope.auth.tenant.id,
      numberId,
      channelType: 'whatsapp',
      provider: 'evolution',
      name,
      status: 'disconnected',
    })
    .returning()
  if (!route) throw new Error('No se pudo crear la vía')
  await tx
    .update(whatsappChannels)
    .set({ externalId: instanceName(scope.auth.tenant.slug, route.id) })
    .where(eq(whatsappChannels.id, route.id))
  return route.id
}

/**
 * Bandeja provisional vigente que se puede reutilizar: sin número, sin vías conectadas y sin
 * más vías que una de Evolution (p. ej. la que crea el registro de la inmobiliaria).
 */
async function reusableProvisional(tx: Tx) {
  const candidates = await tx
    .select()
    .from(whatsappNumbers)
    .where(and(isNull(whatsappNumbers.phoneE164), isNull(whatsappNumbers.archivedAt)))
    .orderBy(asc(whatsappNumbers.createdAt))
  for (const n of candidates) {
    const routes = await routesOf(tx, [n.id])
    if (routes.every((r) => r.provider === 'evolution' && r.status !== 'connected')) {
      return { number: n, evolution: routes[0] ?? null }
    }
  }
  return null
}

/** Crea (o reutiliza) un número/bandeja nuevo y su vía Evolution, sin conectar. */
export async function provisionQrNumber(deps: ChannelDeps, scope: Scope, name?: string) {
  if (!providerConfigured('evolution', deps.env)) {
    throw errors.notConfigured('WhatsApp por QR (Evolution API)')
  }
  return scope.db.run(async (tx) => {
    const reuse = await reusableProvisional(tx)
    if (reuse) {
      if (name && name !== reuse.number.name) {
        await tx
          .update(whatsappNumbers)
          .set({ name })
          .where(eq(whatsappNumbers.id, reuse.number.id))
      }
      const routeId =
        reuse.evolution?.id ??
        (await insertEvolutionRoute(tx, scope, reuse.number.id, name ?? reuse.number.name))
      return { numberId: reuse.number.id, routeId }
    }
    await assertNumberSlot(tx, scope.auth.tenant.id)
    const [hasDefault] = await tx
      .select({ id: whatsappNumbers.id })
      .from(whatsappNumbers)
      .where(eq(whatsappNumbers.isDefault, true))
    const label = name ?? 'WhatsApp'
    const [n] = await tx
      .insert(whatsappNumbers)
      .values({
        tenantId: scope.auth.tenant.id,
        name: label,
        isDefault: !hasDefault,
        testMode: NEW_NUMBERS_START_IN_TEST_MODE,
      })
      .returning()
    if (!n) throw new Error('No se pudo crear el número')
    const routeId = await insertEvolutionRoute(tx, scope, n.id, label)
    await tx
      .update(whatsappNumbers)
      .set({ activeChannelId: routeId })
      .where(eq(whatsappNumbers.id, n.id))
    await audit(tx, scope, {
      action: 'whatsapp_number.created',
      entity: 'whatsapp_number',
      entityId: n.id,
      diff: { name: label, via: 'evolution' },
    })
    return { numberId: n.id, routeId }
  })
}

async function connectResult(
  deps: ChannelDeps,
  scope: Scope,
  routeId: string,
  pairingCode: string | null,
): Promise<NumberConnectResult> {
  return scope.db.read(async (tx) => {
    const route = await getRow(tx, routeId, WA)
    if (!route.numberId) throw errors.notFound('Vía')
    return {
      number: await loadNumber(deps, tx, route.numberId),
      route: toRouteStatus(deps, route, pairingCode),
    }
  })
}

/** CONECTAR por QR una bandeja nueva: número provisional + vía Evolution + QR. */
export async function createQrNumber(
  deps: ChannelDeps,
  scope: Scope,
  input: NumberCreateInput,
): Promise<NumberConnectResult> {
  const { routeId } = await provisionQrNumber(deps, scope, input.name)
  const res = await connectChannel(
    deps,
    scope,
    routeId,
    { provider: 'evolution', ...(input.pairingPhone ? { pairingPhone: input.pairingPhone } : {}) },
    WA,
  )
  return connectResult(deps, scope, routeId, res.pairingCode)
}

/**
 * CONECTAR / RECONECTAR por QR una bandeja existente: misma instancia y QR nuevo. Si se escanea
 * OTRO número, se rechaza (`number_mismatch`) y la bandeja sigue con el suyo.
 */
export async function connectQr(
  deps: ChannelDeps,
  scope: Scope,
  numberId: string,
  input: NumberQrConnectInput,
): Promise<NumberConnectResult> {
  if (!providerConfigured('evolution', deps.env)) {
    throw errors.notConfigured('WhatsApp por QR (Evolution API)')
  }
  const routeId = await scope.db.run(async (tx) => {
    const n = await getNumberRow(tx, numberId, { forUpdate: true })
    if (n.archivedAt) await assertNumberSlot(tx, scope.auth.tenant.id)
    const routes = await routesOf(tx, [n.id])
    const evo = routes.find((r) => r.provider === 'evolution')
    if (evo) return evo.id
    const id = await insertEvolutionRoute(tx, scope, n.id, n.name)
    if (!n.activeChannelId) {
      await tx
        .update(whatsappNumbers)
        .set({ activeChannelId: id })
        .where(eq(whatsappNumbers.id, n.id))
    }
    return id
  })
  const res = await connectChannel(
    deps,
    scope,
    routeId,
    { provider: 'evolution', ...(input.pairingPhone ? { pairingPhone: input.pairingPhone } : {}) },
    WA,
  )
  return connectResult(deps, scope, routeId, res.pairingCode)
}

/** Estado de una vía (Evolution: QR vigente mientras vincula; identifica el número al conectar). */
export async function routeStatus(
  deps: ChannelDeps,
  scope: Scope,
  _numberId: string,
  routeId: string,
): Promise<RouteStatus> {
  // Al vincular, la vía puede UNIRSE a la bandeja que ya tenía ese número y la
  // provisional desaparece; la ventana del QR seguía preguntando por la provisional (404) y se
  // quedaba «esperando» aunque ya estuviera conectada. Se responde por la vía (RLS: solo las del
  // tenant; ajena o inexistente = mismo 404) y `numberId` dice a qué bandeja quedó unida.
  const st = await channelStatus(deps, scope, routeId, WA)
  const route = await scope.db.read((tx) => getRow(tx, routeId, WA))
  return toRouteStatus(deps, route, st.pairingCode)
}

/** ELEGIR la vía activa (por la que salen los mensajes). Nada más cambia. */
export async function setActiveRoute(
  deps: ChannelDeps,
  scope: Scope,
  numberId: string,
  input: ActiveRouteInput,
): Promise<WhatsappNumber> {
  const others = await scope.db.run(async (tx) => {
    const n = await getNumberRow(tx, numberId, { forUpdate: true })
    if (n.archivedAt) throw errors.invalidState('El número está archivado')
    const route = await getRouteOf(tx, numberId, input.routeId)
    if (route.status !== 'connected') {
      throw errors.invalidState('Esa vía no está conectada: conéctala antes de elegirla')
    }
    const now = new Date()
    const [updated] = await tx
      .update(whatsappNumbers)
      .set({
        activeChannelId: route.id,
        routePromptAt: null,
        switchedAt: now,
        switchedBy: scope.auth.userId,
        updatedAt: now,
      })
      .where(eq(whatsappNumbers.id, numberId))
      .returning()
    if (updated) await publishNumber(tx, updated, 'route_switched')
    await audit(tx, scope, {
      action: 'whatsapp_number.route_switched',
      entity: 'whatsapp_number',
      entityId: numberId,
      diff: {
        from: n.activeChannelId,
        to: route.id,
        provider: route.provider,
        disconnectOther: input.disconnectOther,
      },
    })
    if (!input.disconnectOther) return []
    return (await routesOf(tx, [numberId])).filter(
      (r) => r.id !== route.id && r.status !== 'disconnected',
    )
  })
  for (const other of others) await unlinkRouteRow(deps, scope, other)
  return getNumber(deps, scope, numberId)
}
