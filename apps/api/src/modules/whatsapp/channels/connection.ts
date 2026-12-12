import { randomBytes } from 'node:crypto'
import {
  CHANNEL_TYPE_LABELS,
  type ChannelStatus,
  type ChannelVerifyResult,
  type ConnectResult,
  channelTypeOf,
  type MessagingConnectInput,
  type WhatsappChannelStatus,
} from '@inmobiliaria/contracts'
import { and, eq, ne } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import { whatsappChannels } from '../../../db/schema'
import {
  type ChannelRuntime,
  type MessagingProvider,
  ProviderError,
  providerConfigured,
} from '../../../integrations/whatsapp'
import { audit } from '../../../lib/audit'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { bindError, bindIfConnected } from '../numbers/bind'
import {
  applyStatus,
  type ChannelDeps,
  type ChannelTypes,
  channelAad,
  decryptCredentials,
  getRow,
  hashSecret,
  patchRow,
  providerHttpError,
  rowChannelType,
  toRuntime,
  toStatus,
  webhookUrlFor,
} from './shared'

// ---------------------------------------------------------------------------
// Conexión
// ---------------------------------------------------------------------------

/** Secreto de la app de Meta con que se firman los webhooks de un canal de Instagram/Messenger. */
export function metaAppSecretFor(
  env: AppDeps['env'],
  provider: 'instagram' | 'messenger',
  creds: Record<string, unknown> | null,
): string | null {
  const own = creds && typeof creds.appSecret === 'string' ? creds.appSecret : null
  if (own) return own
  if (provider === 'instagram' && creds?.loginType !== 'facebook') {
    return env.INSTAGRAM_APP_SECRET ?? env.META_APP_SECRET ?? null
  }
  return env.META_APP_SECRET ?? null
}

export async function connectChannel(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  input: MessagingConnectInput,
  types?: ChannelTypes,
): Promise<ConnectResult> {
  const row = await scope.db.read((tx) => getRow(tx, id, types))
  if (row.provider !== input.provider) {
    throw errors.badRequest('El proveedor no coincide con el del canal')
  }
  const webhookUrl = webhookUrlFor(deps.env, input.provider, id)
  let credentials: Record<string, unknown> | null = decryptCredentials(deps, row)
  let secret: string
  let verifyTokenOut: string | null = null
  let externalId = row.externalId

  if (input.provider === 'evolution') {
    if (!providerConfigured('evolution', deps.env) && !credentials) {
      throw errors.notConfigured('Evolution API (EVOLUTION_API_URL / EVOLUTION_API_KEY)')
    }
    secret = randomBytes(24).toString('hex')
    externalId = row.externalId ?? `inmo-${scope.auth.tenant.slug.slice(0, 40)}-${id.slice(0, 8)}`
    // SEC-40: token propio de la instancia (se conserva al reconectar la misma instancia).
    const token =
      typeof credentials?.instanceToken === 'string'
        ? credentials.instanceToken
        : randomBytes(24).toString('hex')
    credentials = { ...(credentials ?? {}), instanceToken: token }
  } else if (input.provider === 'meta') {
    credentials = {
      phoneNumberId: input.phoneNumberId,
      wabaId: input.wabaId,
      accessToken: input.accessToken,
      ...(input.appSecret ? { appSecret: input.appSecret } : {}),
    }
    if (!input.appSecret && !deps.env.META_APP_SECRET) {
      throw errors.badRequest('Falta el secreto de la app de Meta (appSecret o META_APP_SECRET)')
    }
    secret = input.verifyToken ?? randomBytes(18).toString('hex')
    verifyTokenOut = input.verifyToken ? null : secret
    externalId = input.phoneNumberId
  } else if (input.provider === 'twilio') {
    credentials = {
      accountSid: input.accountSid,
      authToken: input.authToken,
      fromNumber: input.fromNumber,
      ...(input.messagingServiceSid ? { messagingServiceSid: input.messagingServiceSid } : {}),
      ...(credentials && typeof credentials.contentSids === 'object'
        ? { contentSids: credentials.contentSids }
        : {}),
    }
    secret = randomBytes(18).toString('hex')
    externalId = input.messagingServiceSid ?? input.fromNumber
  } else if (input.provider === 'instagram') {
    credentials = {
      loginType: input.loginType,
      accessToken: input.accessToken,
      // Si no viene, el proveedor lo lee de GET /me (se completa tras conectar).
      igUserId: input.igUserId ?? '00000',
      ...(input.pageId ? { pageId: input.pageId } : {}),
      ...(input.appSecret ? { appSecret: input.appSecret } : {}),
      ...(input.appId ? { appId: input.appId } : {}),
    }
    if (!metaAppSecretFor(deps.env, 'instagram', credentials)) {
      throw errors.badRequest(
        'Falta el secreto de la app (appSecret, INSTAGRAM_APP_SECRET o META_APP_SECRET)',
      )
    }
    secret = input.verifyToken ?? randomBytes(18).toString('hex')
    verifyTokenOut = input.verifyToken ? null : secret
    externalId = input.igUserId ?? null
  } else {
    credentials = {
      pageId: input.pageId,
      accessToken: input.accessToken,
      ...(input.appSecret ? { appSecret: input.appSecret } : {}),
      ...(input.appId ? { appId: input.appId } : {}),
    }
    if (!metaAppSecretFor(deps.env, 'messenger', credentials)) {
      throw errors.badRequest('Falta el secreto de la app de Meta (appSecret o META_APP_SECRET)')
    }
    secret = input.verifyToken ?? randomBytes(18).toString('hex')
    verifyTokenOut = input.verifyToken ? null : secret
    externalId = input.pageId
  }

  const runtime: ChannelRuntime = {
    id,
    tenantId: row.tenantId,
    provider: input.provider,
    externalId,
    credentials,
    webhookUrl,
    webhookSecret: secret,
  }
  const label = CHANNEL_TYPE_LABELS[channelTypeOf(input.provider)]
  let state: Awaited<ReturnType<MessagingProvider['connect']>>
  try {
    const provider = deps.integrations.providers(runtime)
    state = await provider.connect(
      input.provider === 'evolution' && input.pairingPhone
        ? { pairingPhone: input.pairingPhone }
        : undefined,
    )
  } catch (err) {
    const httpErr = providerHttpError(err, label)
    await scope.db.run(async (tx) => {
      const current = await getRow(tx, id)
      await applyStatus(tx, current, { status: 'error', lastError: httpErr.message })
    })
    throw httpErr
  }
  const finalExternalId = state.externalId ?? externalId
  if (input.provider === 'instagram' && credentials) {
    if (!finalExternalId || !/^\d{5,30}$/.test(finalExternalId)) {
      throw errors.badRequest('Meta no devolvió el id de la cuenta profesional de Instagram')
    }
    credentials = { ...credentials, igUserId: finalExternalId }
  }
  if (state.credentialsPatch && credentials) {
    credentials = { ...credentials, ...state.credentialsPatch }
  }

  const updated = await scope.db.run(async (tx) => {
    const current = await getRow(tx, id)
    // La misma cuenta de Instagram / página no puede estar conectada en dos canales.
    if (finalExternalId && finalExternalId !== current.externalId) {
      const [dup] = await deps.data.withSystem((sys) =>
        sys
          .select({ id: whatsappChannels.id })
          .from(whatsappChannels)
          .where(
            and(
              eq(whatsappChannels.provider, input.provider),
              eq(whatsappChannels.externalId, finalExternalId),
              ne(whatsappChannels.id, id),
            ),
          ),
      )
      if (dup) throw errors.conflict('Esa cuenta ya está conectada en otro canal')
    }
    await patchRow(tx, id, {
      externalId: finalExternalId,
      webhookSecretHash: hashSecret(secret),
      // Token nuevo → la renovación automática empieza de cero (a las 24 h).
      ...(input.provider === 'instagram'
        ? {
            tokenExpiresAt: null,
            tokenRefreshedAt: null,
            tokenRefreshError: null,
            tokenAlertedAt: null,
          }
        : {}),
      credentialsEncrypted:
        input.provider === 'evolution' && !credentials
          ? current.credentialsEncrypted
          : deps.cipher.encryptJson(credentials ?? {}, channelAad(row.tenantId, id)),
    })
    const fresh = await getRow(tx, id)
    const out = await applyStatus(tx, fresh, {
      status: state.status,
      qrCode: state.qrCode,
      phoneNumber: state.phoneNumber,
      accountHandle: state.accountHandle ?? null,
      lastError: null,
    })
    await audit(tx, scope, {
      action: 'whatsapp_channel.connected',
      entity: 'whatsapp_channel',
      entityId: id,
      diff: { provider: input.provider, status: state.status },
    })
    return out
  })
  // con el número ya conocido (Meta, Twilio, instancia ya vinculada) se identifica la bandeja.
  const rejected = bindError(await bindIfConnected(deps, updated, scope.auth.userId))
  if (rejected) throw rejected
  return { ...toStatus(updated, state.pairingCode), verifyToken: verifyTokenOut, webhookUrl }
}

/** Sondeo de estado (Evolution: refresca el QR mientras vincula). */
export async function channelStatus(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  types?: ChannelTypes,
): Promise<ChannelStatus> {
  const row = await scope.db.read((tx) => getRow(tx, id, types))
  const canQuery =
    row.provider === 'evolution'
      ? Boolean(row.externalId && row.webhookSecretHash) &&
        (providerConfigured('evolution', deps.env) || Boolean(row.credentialsEncrypted))
      : Boolean(row.credentialsEncrypted)
  // Solo admin refresca contra el proveedor (escribe el estado; RLS: admins).
  if (!canQuery || row.status === 'disconnected' || scope.auth.role !== 'admin')
    return toStatus(row)
  try {
    const state = await deps.integrations.providers(toRuntime(deps, row)).status()
    const updated = await scope.db.run(async (tx) =>
      applyStatus(tx, await getRow(tx, id), {
        status: state.status,
        qrCode: state.qrCode ?? null,
        phoneNumber: state.phoneNumber,
        accountHandle: state.accountHandle ?? null,
      }),
    )
    // al quedar vinculado se identifica la bandeja (rechazo → la vía queda en error).
    if (bindError(await bindIfConnected(deps, updated, scope.auth.userId))) {
      return toStatus(await scope.db.read((tx) => getRow(tx, id)))
    }
    return toStatus(updated, state.pairingCode)
  } catch (err) {
    const httpErr = providerHttpError(err)
    const updated = await scope.db.run(async (tx) =>
      patchRow(tx, id, { lastError: httpErr.message }),
    )
    return toStatus(updated)
  }
}

/**
 * "Probar": verifica las credenciales guardadas contra el proveedor (Graph `GET /me` / página,
 * estado de la cuenta de Twilio, instancia de Evolution) sin enviar mensajes. Un fallo deja el
 * canal en `error` con el motivo.
 */
export async function verifyChannel(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  types?: ChannelTypes,
): Promise<ChannelVerifyResult> {
  const row = await scope.db.read((tx) => getRow(tx, id, types))
  const checkedAt = deps.integrations.clock.now().toISOString()
  if (!row.credentialsEncrypted && row.provider !== 'evolution') {
    return {
      id,
      ok: false,
      status: row.status as WhatsappChannelStatus,
      account: null,
      error: 'El canal no tiene credenciales: conéctalo primero',
      checkedAt,
    }
  }
  const label = CHANNEL_TYPE_LABELS[rowChannelType(row)]
  try {
    const state = await deps.integrations.providers(toRuntime(deps, row)).status()
    const updated = await scope.db.run(async (tx) =>
      applyStatus(tx, await getRow(tx, id), {
        status: state.status,
        phoneNumber: state.phoneNumber,
        accountHandle: state.accountHandle ?? null,
        lastError: null,
      }),
    )
    const rejected = bindError(await bindIfConnected(deps, updated, scope.auth.userId))
    if (rejected) {
      return { id, ok: false, status: 'error', account: null, error: rejected.message, checkedAt }
    }
    return {
      id,
      ok: state.status === 'connected',
      status: updated.status as WhatsappChannelStatus,
      account: state.accountHandle ?? state.phoneNumber ?? updated.accountHandle,
      error: null,
      checkedAt,
    }
  } catch (err) {
    const httpErr = providerHttpError(err, label)
    const updated = await scope.db.run(async (tx) =>
      applyStatus(tx, await getRow(tx, id), { status: 'error', lastError: httpErr.message }),
    )
    return {
      id,
      ok: false,
      status: updated.status as WhatsappChannelStatus,
      account: null,
      error: httpErr.message,
      checkedAt,
    }
  }
}

export async function disconnectChannel(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  types?: ChannelTypes,
): Promise<ChannelStatus> {
  const row = await scope.db.read((tx) => getRow(tx, id, types))
  try {
    await deps.integrations.providers(toRuntime(deps, row)).disconnect()
  } catch (err) {
    if (!(err instanceof ProviderError && err.code === 'not_configured'))
      throw providerHttpError(err, CHANNEL_TYPE_LABELS[rowChannelType(row)])
  }
  const updated = await scope.db.run(async (tx) => {
    const out = await applyStatus(tx, await getRow(tx, id), {
      status: 'disconnected',
      qrCode: null,
      manual: true,
    })
    await audit(tx, scope, {
      action: 'whatsapp_channel.disconnected',
      entity: 'whatsapp_channel',
      entityId: id,
    })
    return out
  })
  return toStatus(updated)
}
