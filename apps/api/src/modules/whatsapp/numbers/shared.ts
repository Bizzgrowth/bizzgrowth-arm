import type {
  NumberState,
  RouteStatus,
  WhatsappChannelStatus,
  WhatsappNumber,
  WhatsappProvider,
  WhatsappRoute,
} from '@inmobiliaria/contracts'
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { tenants, whatsappChannels, whatsappNumbers, whatsappReception } from '../../../db/schema'
import { errors } from '../../../lib/errors'
import { publishEvent } from '../../../realtime/hub'
import { type ChannelDeps, type ChannelRow, decryptCredentials, toStatus } from '../channels/shared'

// Base de las bandejas (números de WhatsApp): filas, forma de respuesta, límite y eventos.

export type NumberRow = typeof whatsappNumbers.$inferSelect
/** Vía con su salud de recepción («Sin recepción desde…» solo tras avisar). */
export type RouteRow = ChannelRow & { receptionLostSince?: Date | null }

/** SEC-40: vías Evolution anteriores al token por instancia se aceptan sin `apikey` 7 días. */
export const SEC40_GRACE_MS = 7 * 24 * 60 * 60_000
/** Calentamiento de una vía Evolution nueva: sin proactivos (CANALES-Y-BANDEJA.md §7). */
export const WARMUP_MS = 7 * 24 * 60 * 60_000
/**
 * Modo prueba de los números NUEVOS: el diseño lo propone encendido, pero es una pregunta
 * abierta al usuario (§10.6). Mientras no la responda, nace apagado (el asistente responde a
 * todos, como hoy) y el administrador lo enciende desde el panel (`PATCH testMode`).
 */
export const NEW_NUMBERS_START_IN_TEST_MODE = false

/** ¿La vía Evolution necesita "Reconectar" para tener su token propio (SEC-40)? */
export function routeRequiresReconnect(deps: Pick<ChannelDeps, 'cipher'>, route: ChannelRow) {
  if (route.provider !== 'evolution' || !route.webhookSecretHash) return false
  const creds = decryptCredentials(deps, route)
  return typeof creds?.instanceToken !== 'string'
}

function numberState(n: NumberRow, routes: ChannelRow[]): NumberState {
  if (n.archivedAt) return 'archived'
  if (!n.phoneE164) return 'pending'
  return routes.some((r) => r.status === 'connected') ? 'connected' : 'disconnected'
}

export function toRoute(
  deps: Pick<ChannelDeps, 'cipher'>,
  n: NumberRow,
  r: RouteRow,
): WhatsappRoute {
  return {
    id: r.id,
    provider: r.provider as WhatsappProvider,
    status: r.status as WhatsappChannelStatus,
    active: n.activeChannelId === r.id,
    connectedAt: r.connectedAt?.toISOString() ?? null,
    requiresReconnect: routeRequiresReconnect(deps, r),
    qualityRating: r.qualityRating,
    externalId: r.externalId,
    lastError: r.lastError,
    receptionLostSince: r.receptionLostSince?.toISOString() ?? null,
    // caída ya avisada (down-watch.ts) y todavía sin reconectar.
    downSince:
      r.downAlertedAt && r.status !== 'connected' ? (r.downSince?.toISOString() ?? null) : null,
    createdAt: r.createdAt.toISOString(),
  }
}

export function toNumber(
  deps: Pick<ChannelDeps, 'cipher'>,
  n: NumberRow,
  routes: RouteRow[],
): WhatsappNumber {
  return {
    id: n.id,
    name: n.name,
    phoneE164: n.phoneE164,
    isDefault: n.isDefault,
    state: numberState(n, routes),
    archivedAt: n.archivedAt?.toISOString() ?? null,
    activeRouteId: n.activeChannelId,
    routeChoiceNeeded: Boolean(n.routePromptAt),
    testMode: n.testMode,
    testContacts: n.testContacts,
    warmupUntil: n.warmupUntil?.toISOString() ?? null,
    switchedAt: n.switchedAt?.toISOString() ?? null,
    lastError: n.lastError,
    routes: routes.map((r) => toRoute(deps, n, r)),
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  }
}

export function toRouteStatus(
  deps: Pick<ChannelDeps, 'cipher'>,
  route: ChannelRow,
  pairingCode: string | null = null,
): RouteStatus {
  return {
    ...toStatus(route, pairingCode),
    numberId: route.numberId ?? '',
    requiresReconnect: routeRequiresReconnect(deps, route),
  }
}

/** Número del tenant de la transacción (RLS): ajeno o inexistente = mismo 404. */
export async function getNumberRow(tx: Tx, id: string, opts: { forUpdate?: boolean } = {}) {
  const q = tx.select().from(whatsappNumbers).where(eq(whatsappNumbers.id, id))
  const [row] = opts.forUpdate ? await q.for('update') : await q
  if (!row) throw errors.notFound('Número de WhatsApp')
  return row
}

export async function routesOf(tx: Tx, numberIds: string[]): Promise<RouteRow[]> {
  if (numberIds.length === 0) return []
  const rows = await tx
    .select({
      route: whatsappChannels,
      since: whatsappReception.since,
      alertedAt: whatsappReception.alertedAt,
    })
    .from(whatsappChannels)
    .leftJoin(whatsappReception, eq(whatsappReception.channelId, whatsappChannels.id))
    .where(inArray(whatsappChannels.numberId, numberIds))
    .orderBy(asc(whatsappChannels.createdAt))
  // Se ve tras el aviso y hasta que se vuelve a vincular (la vigilancia lo re-marca si tampoco).
  return rows.map((r) => ({
    ...r.route,
    receptionLostSince:
      r.alertedAt && r.alertedAt.getTime() >= (r.route.connectedAt?.getTime() ?? 0)
        ? r.since
        : null,
  }))
}

/** Vía de ESE número (si la vía es de otro número o de otro tenant: el mismo 404). */
export async function getRouteOf(tx: Tx, numberId: string, routeId: string): Promise<ChannelRow> {
  const [row] = await tx
    .select()
    .from(whatsappChannels)
    .where(and(eq(whatsappChannels.id, routeId), eq(whatsappChannels.numberId, numberId)))
  if (!row) throw errors.notFound('Vía')
  return row
}

export async function loadNumber(deps: Pick<ChannelDeps, 'cipher'>, tx: Tx, id: string) {
  const n = await getNumberRow(tx, id)
  return toNumber(deps, n, await routesOf(tx, [n.id]))
}

/** Uso del límite de números vigentes (no archivados) del tenant. */
export async function numbersUsage(tx: Tx, tenantId: string) {
  const [t] = await tx
    .select({ limit: tenants.whatsappNumbersLimit })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
  const [used] = await tx
    .select({ n: count() })
    .from(whatsappNumbers)
    .where(and(eq(whatsappNumbers.tenantId, tenantId), isNull(whatsappNumbers.archivedAt)))
  return { limit: t?.limit ?? 1, used: Number(used?.n ?? 0) }
}

/** 402 PLAN_LIMIT si ya no cabe otro número vigente (lo fija la plataforma; sin precios). */
export async function assertNumberSlot(tx: Tx, tenantId: string) {
  const { limit, used } = await numbersUsage(tx, tenantId)
  if (used >= limit) {
    throw errors.planLimit(
      `Tu inmobiliaria puede tener ${limit} número${limit === 1 ? '' : 's'} de WhatsApp conectado${limit === 1 ? '' : 's'}. Para agregar otro, pide a la plataforma que amplíe el límite.`,
      { resource: 'whatsappNumbers', current: used, limit },
    )
  }
}

/** Evento `whatsapp.number` (la web refresca la tarjeta del número y el banner de elección). */
export async function publishNumber(
  tx: Tx,
  n: Pick<NumberRow, 'id' | 'tenantId' | 'activeChannelId' | 'routePromptAt'>,
  action: 'identified' | 'joined' | 'route_switched' | 'updated' | 'archived' | 'deleted',
) {
  await publishEvent(tx, n.tenantId, 'whatsapp.number', {
    numberId: n.id,
    action,
    activeRouteId: n.activeChannelId,
    routeChoiceNeeded: Boolean(n.routePromptAt),
  })
}
