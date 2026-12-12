import { createHash, timingSafeEqual } from 'node:crypto'
import type {
  ChannelStatus,
  ChannelType,
  MessagingChannel,
  MessagingProvider as MessagingProviderKind,
  WhatsappChannel,
  WhatsappChannelStatus,
  WhatsappProvider,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import type { Tx } from '../../../db/client'
import { whatsappChannels } from '../../../db/schema'
import {
  type ChannelRuntime,
  ProviderError,
  providerConfigured,
} from '../../../integrations/whatsapp'
import { AppError, errors } from '../../../lib/errors'
import { publishEvent } from '../../../realtime/hub'

// Base de los canales: filas, cifrado de credenciales, URLs de webhook, forma de respuesta y
// cambios de estado (con su evento `whatsapp.status`).

export type ChannelRow = typeof whatsappChannels.$inferSelect
export type ChannelDeps = Pick<AppDeps, 'env' | 'cipher' | 'integrations' | 'data' | 'logger'>
/** Tipos de canal visibles desde la ruta que llama (todos si se omite). */
export type ChannelTypes = readonly ChannelType[] | undefined

export const channelAad = (tenantId: string, channelId: string) =>
  `${tenantId}:whatsapp:${channelId}`
export const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex')

/** Compara un secreto recibido con el hash guardado (tiempo constante). */
export function secretMatches(secret: string | null | undefined, hash: string | null): boolean {
  if (!secret || !hash) return false
  const a = Buffer.from(hashSecret(secret), 'hex')
  const b = Buffer.from(hash, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

const webhookBase = (env: AppDeps['env']) =>
  (env.WHATSAPP_WEBHOOK_BASE_URL ?? env.API_PUBLIC_URL).replace(/\/+$/, '')

/** URL del webhook de ESE canal (WhatsApp: `/webhooks/whatsapp/:provider/:id`). */
export function webhookUrlFor(
  env: AppDeps['env'],
  provider: MessagingProviderKind,
  channelId: string,
) {
  if (provider === 'instagram' || provider === 'messenger') {
    return `${webhookBase(env)}/webhooks/${provider}/${channelId}`
  }
  // Evolution vive en la red interna; su webhook va directo a la API (sin Internet).
  const base =
    provider === 'evolution' && env.EVOLUTION_WEBHOOK_BASE_URL
      ? env.EVOLUTION_WEBHOOK_BASE_URL.replace(/\/+$/, '')
      : webhookBase(env)
  return `${base}/webhooks/whatsapp/${provider}/${channelId}`
}

/** URL compartida de WhatsApp Cloud API (app de la plataforma, enrutada por phone_number_id). */
export function sharedWhatsappMetaUrl(env: AppDeps['env']) {
  if (!env.META_WEBHOOK_VERIFY_TOKEN || !env.META_APP_SECRET) return null
  return `${webhookBase(env)}/webhooks/whatsapp/meta`
}

/**
 * URL compartida de la app de la PLATAFORMA (una por objeto de Meta, enrutada por el id de la
 * cuenta). Solo si el servidor tiene `META_WEBHOOK_VERIFY_TOKEN`.
 */
export function sharedWebhookUrlFor(env: AppDeps['env'], provider: MessagingProviderKind) {
  if (provider !== 'instagram' && provider !== 'messenger') return null
  if (!env.META_WEBHOOK_VERIFY_TOKEN) return null
  return `${webhookBase(env)}/webhooks/${provider}`
}

export function decryptCredentials(
  deps: Pick<AppDeps, 'cipher'>,
  row: ChannelRow,
): Record<string, unknown> | null {
  if (!row.credentialsEncrypted) return null
  try {
    return deps.cipher.decryptJson<Record<string, unknown>>(
      row.credentialsEncrypted,
      channelAad(row.tenantId, row.id),
    )
  } catch {
    return null
  }
}

export function toRuntime(deps: Pick<AppDeps, 'cipher'>, row: ChannelRow): ChannelRuntime {
  return {
    id: row.id,
    tenantId: row.tenantId,
    provider: row.provider as MessagingProviderKind,
    externalId: row.externalId,
    credentials: decryptCredentials(deps, row),
  }
}

export const rowChannelType = (row: Pick<ChannelRow, 'channelType'>): ChannelType =>
  (row.channelType as ChannelType | null) ?? 'whatsapp'

/**
 * `numberDefault`: en WhatsApp el predeterminado es del NÚMERO; la vía lo muestra si es
 * la activa de ese número (así sigue habiendo un solo "predeterminado" en la lista).
 */
export function toMessagingChannel(
  env: AppDeps['env'],
  row: ChannelRow,
  numberDefault = false,
): MessagingChannel {
  const provider = row.provider as MessagingProviderKind
  return {
    id: row.id,
    channelType: rowChannelType(row),
    provider,
    name: row.name,
    isDefault: rowChannelType(row) === 'whatsapp' ? numberDefault : row.isDefault,
    numberId: row.numberId ?? null,
    status: row.status as WhatsappChannelStatus,
    phoneNumber: row.phoneNumber,
    accountHandle: row.accountHandle,
    connectedAt: row.connectedAt?.toISOString() ?? null,
    externalId: row.externalId,
    lastError: row.lastError,
    downSince:
      row.downAlertedAt && row.status !== 'connected'
        ? (row.downSince?.toISOString() ?? null)
        : null,
    hasCredentials: Boolean(row.credentialsEncrypted),
    webhookUrl: webhookUrlFor(env, provider, row.id),
    sharedWebhookUrl: sharedWebhookUrlFor(env, provider),
    providerConfigured: providerConfigured(provider, env),
    token:
      provider === 'instagram'
        ? {
            expiresAt: row.tokenExpiresAt?.toISOString() ?? null,
            refreshedAt: row.tokenRefreshedAt?.toISOString() ?? null,
            refreshError: row.tokenRefreshError,
          }
        : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** Forma del contrato de WhatsApp (whatsapp.ts) + los campos nuevos (aditivos). */
export function toChannel(
  env: AppDeps['env'],
  row: ChannelRow,
  numberDefault = false,
): WhatsappChannel & MessagingChannel {
  const c = toMessagingChannel(env, row, numberDefault)
  return { ...c, provider: c.provider as WhatsappProvider }
}

export function toStatus(row: ChannelRow, pairingCode: string | null = null): ChannelStatus {
  return {
    id: row.id,
    status: row.status as WhatsappChannelStatus,
    qrCode: row.qrCode,
    pairingCode,
    phoneNumber: row.phoneNumber ?? row.accountHandle,
    connectedAt: row.connectedAt?.toISOString() ?? null,
    lastError: row.lastError,
  }
}

/** Traduce errores del proveedor a errores HTTP con mensaje en español. */
export function providerHttpError(err: unknown, label = 'WhatsApp'): AppError {
  if (err instanceof ProviderError) {
    if (err.code === 'not_configured')
      return new AppError(503, 'INTEGRATION_NOT_CONFIGURED', err.message)
    if (err.code === 'invalid_credentials')
      return errors.badRequest(`Credenciales rechazadas por el proveedor: ${err.message}`)
    if (err.code === 'unsupported') return errors.badRequest(err.message)
    return new AppError(502, 'UPSTREAM_ERROR', `El proveedor de ${label} falló: ${err.message}`)
  }
  if (err instanceof AppError) return err
  return new AppError(502, 'UPSTREAM_ERROR', `El proveedor de ${label} falló`)
}

export async function getRow(tx: Tx, id: string, types?: ChannelTypes): Promise<ChannelRow> {
  const [row] = await tx.select().from(whatsappChannels).where(eq(whatsappChannels.id, id))
  if (!row || (types && !types.includes(rowChannelType(row)))) throw errors.notFound('Canal')
  return row
}

export async function patchRow(
  tx: Tx,
  id: string,
  patch: Partial<typeof whatsappChannels.$inferInsert>,
) {
  const [row] = await tx
    .update(whatsappChannels)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(whatsappChannels.id, id))
    .returning()
  if (!row) throw errors.notFound('Canal')
  return row
}

/** Estados que cuentan como CAÍDA si la vía estaba conectada. */
const DOWN_STATUSES: ReadonlySet<string> = new Set(['disconnected', 'error'])

/**
 * marca de caída. Conectada → desconectada/con error SIN que la desconecten desde el panel
 * (`manual`) = caída (`down_since`, la vigila `down-watch.ts`); al conectarse se limpia (el aviso
 * de reconexión lo decide la vigilancia con `down_alerted_at`). Desconectar a mano no es caída.
 */
function downPatch(row: ChannelRow, status: string, manual: boolean, now: Date) {
  if (status === 'connected') return { downSince: null }
  if (manual) return { downSince: null, downAlertedAt: null }
  if (row.status === 'connected' && DOWN_STATUSES.has(status)) return { downSince: now }
  return {}
}

/** Aplica un cambio de estado y emite `whatsapp.status` si cambió. */
export async function applyStatus(
  tx: Tx,
  row: ChannelRow,
  next: {
    status: WhatsappChannelStatus
    qrCode?: string | null
    phoneNumber?: string | null
    accountHandle?: string | null
    lastError?: string | null
    /** la desconectó una persona desde el panel (no es una caída: sin aviso). */
    manual?: boolean
  },
): Promise<ChannelRow> {
  const connected = next.status === 'connected'
  const updated = await patchRow(tx, row.id, {
    ...downPatch(row, next.status, next.manual === true, new Date()),
    status: next.status,
    qrCode: connected ? null : next.qrCode !== undefined ? next.qrCode : row.qrCode,
    phoneNumber: next.phoneNumber ?? row.phoneNumber,
    accountHandle: next.accountHandle ?? row.accountHandle,
    connectedAt: connected
      ? row.status === 'connected'
        ? row.connectedAt
        : new Date()
      : row.connectedAt,
    lastError: next.lastError !== undefined ? next.lastError : connected ? null : row.lastError,
  })
  if (
    updated.status !== row.status ||
    updated.phoneNumber !== row.phoneNumber ||
    updated.accountHandle !== row.accountHandle
  ) {
    await publishEvent(tx, row.tenantId, 'whatsapp.status', {
      channelId: row.id,
      status: updated.status as WhatsappChannelStatus,
      phoneNumber: updated.phoneNumber ?? updated.accountHandle,
    })
  }
  return updated
}

/** Estado desde un webhook (sistema): CONNECTION_UPDATE / QRCODE_UPDATED. */
export async function applyChannelEvent(
  deps: Pick<AppDeps, 'data'>,
  channelId: string,
  next: { status: WhatsappChannelStatus; qrCode?: string | null; phoneNumber?: string | null },
): Promise<ChannelRow> {
  return deps.data.withSystem(async (tx) => {
    const row = await getRow(tx, channelId)
    return applyStatus(tx, row, next)
  })
}
