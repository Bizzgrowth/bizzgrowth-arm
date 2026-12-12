import {
  CHANNEL_TYPE_LABELS,
  type NumberDeleteResult,
  type RouteStatus,
} from '@inmobiliaria/contracts'
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { whatsappChannels, whatsappNumbers } from '../../../db/schema'
import { ProviderError } from '../../../integrations/whatsapp'
import { audit } from '../../../lib/audit'
import type { Scope } from '../../../lib/scope'
import {
  applyStatus,
  type ChannelDeps,
  type ChannelRow,
  getRow,
  providerHttpError,
  toRuntime,
} from '../channels/shared'
import {
  getNumberRow,
  getRouteOf,
  type NumberRow,
  publishNumber,
  routesOf,
  toRouteStatus,
} from './shared'

/*
 * DESVINCULAR y BORRAR:
 *  - DESVINCULAR una vía: cierra su sesión en el proveedor (Evolution `logout`; Meta/Twilio dejan
 *    de usarse: sus webhooks se ignoran mientras esté desvinculada). La vía, la bandeja, sus
 *    conversaciones, leads e historial SE CONSERVAN; "Conectar" la vuelve a vincular (mismo número
 *    → sigue todo; otro número → rechazado).
 *  - BORRAR una vía: además la elimina en el proveedor (instancia de Evolution) y borra la fila.
 *    Sus mensajes quedan (pierden solo la marca de vía: `channel_id` → NULL).
 *  - BORRAR una bandeja: sin historial (nunca tuvo número ni mensajes) se borra; con historial se
 *    ARCHIVA: sale del límite, deja de ser predeterminada, sus vías se RETIRAN (sin credenciales,
 *    sin webhook, sin instancia) pero las filas quedan para que sus mensajes sigan asociados a la
 *    bandeja. Conectar otra vez ese número la desarchiva y sigue todo. Nunca se borran
 *    conversaciones, mensajes ni leads.
 */

const WA = ['whatsapp'] as const

/** Cierra la sesión en el proveedor (un 404 o "no configurado" no bloquea). */
async function providerDisconnect(deps: ChannelDeps, row: ChannelRow, remove: boolean) {
  try {
    const provider = deps.integrations.providers(toRuntime(deps, row))
    await provider.disconnect()
    if (remove) await provider.remove()
  } catch (err) {
    if (err instanceof ProviderError && err.code === 'not_configured') return
    if (remove) {
      deps.logger.warn({ err, channelId: row.id }, 'no se pudo limpiar la vía en el proveedor')
      return
    }
    throw providerHttpError(err, CHANNEL_TYPE_LABELS.whatsapp)
  }
}

/** Si la vía que se apaga era la activa, pasa a otra conectada del mismo número (si hay). */
async function moveActiveAway(tx: Tx, numberId: string, routeId: string) {
  const [n] = await tx.select().from(whatsappNumbers).where(eq(whatsappNumbers.id, numberId))
  if (!n || n.activeChannelId !== routeId) return n ?? null
  const [other] = await tx
    .select({ id: whatsappChannels.id })
    .from(whatsappChannels)
    .where(
      and(
        eq(whatsappChannels.numberId, numberId),
        ne(whatsappChannels.id, routeId),
        eq(whatsappChannels.status, 'connected'),
      ),
    )
    .limit(1)
  if (!other) return n
  const [updated] = await tx
    .update(whatsappNumbers)
    .set({ activeChannelId: other.id, routePromptAt: null, switchedAt: new Date() })
    .where(eq(whatsappNumbers.id, numberId))
    .returning()
  if (updated) await publishNumber(tx, updated, 'route_switched')
  return updated ?? n
}

/** Desvincula una vía ya cargada (también lo usa "elegir vía" con `disconnectOther`). */
export async function unlinkRouteRow(
  deps: ChannelDeps,
  scope: Scope,
  row: ChannelRow,
): Promise<ChannelRow> {
  await providerDisconnect(deps, row, false)
  return scope.db.run(async (tx) => {
    const current = await getRow(tx, row.id, WA)
    const out = await applyStatus(tx, current, {
      status: 'disconnected',
      qrCode: null,
      manual: true,
    })
    if (current.numberId) await moveActiveAway(tx, current.numberId, current.id)
    await audit(tx, scope, {
      action: 'whatsapp_route.unlinked',
      entity: 'whatsapp_channel',
      entityId: row.id,
      diff: { provider: row.provider, numberId: row.numberId },
    })
    return out
  })
}

export async function unlinkRoute(
  deps: ChannelDeps,
  scope: Scope,
  numberId: string,
  routeId: string,
): Promise<RouteStatus> {
  const row = await scope.db.read((tx) => getRouteOf(tx, numberId, routeId))
  return toRouteStatus(deps, await unlinkRouteRow(deps, scope, row))
}

/**
 * ¿La bandeja tiene historial? Alguna vez tuvo número o alguna de sus vías estuvo conectada
 * (solo así pudo recibir o enviar mensajes). Conservador y sin recorrer `messages`.
 */
function hasHistory(n: NumberRow, routes: ChannelRow[]) {
  return Boolean(n.phoneE164) || routes.some((r) => r.connectedAt !== null)
}

/** El predeterminado pasa al número vigente más antiguo (si el que se va lo era). */
async function reassignDefault(tx: Tx, gone: NumberRow) {
  if (!gone.isDefault) return
  const [next] = await tx
    .select({ id: whatsappNumbers.id })
    .from(whatsappNumbers)
    .where(and(isNull(whatsappNumbers.archivedAt), ne(whatsappNumbers.id, gone.id)))
    .orderBy(asc(whatsappNumbers.createdAt))
    .limit(1)
  if (next) {
    await tx.update(whatsappNumbers).set({ isDefault: true }).where(eq(whatsappNumbers.id, next.id))
  }
}

/** Borra o archiva una bandeja ya bloqueada en `tx` (sus vías ya se limpiaron en el proveedor). */
export async function retireNumber(
  tx: Tx,
  scope: Scope,
  n: NumberRow,
  routes: ChannelRow[],
): Promise<NumberDeleteResult> {
  const now = new Date()
  if (!hasHistory(n, routes)) {
    await tx.delete(whatsappNumbers).where(eq(whatsappNumbers.id, n.id))
    await reassignDefault(tx, n)
    await publishNumber(tx, n, 'deleted')
    await audit(tx, scope, {
      action: 'whatsapp_number.deleted',
      entity: 'whatsapp_number',
      entityId: n.id,
      diff: { name: n.name },
    })
    return { id: n.id, outcome: 'deleted' }
  }
  const [archived] = await tx
    .update(whatsappNumbers)
    .set({
      archivedAt: now,
      isDefault: false,
      activeChannelId: null,
      routePromptAt: null,
      updatedAt: now,
    })
    .where(eq(whatsappNumbers.id, n.id))
    .returning()
  if (routes.length > 0) {
    await tx
      .update(whatsappChannels)
      .set({
        status: 'disconnected',
        qrCode: null,
        credentialsEncrypted: null,
        webhookSecretHash: null,
        externalId: null,
        lastError: null,
        updatedAt: now,
      })
      .where(
        inArray(
          whatsappChannels.id,
          routes.map((r) => r.id),
        ),
      )
  }
  await reassignDefault(tx, n)
  if (archived) await publishNumber(tx, archived, 'archived')
  await audit(tx, scope, {
    action: 'whatsapp_number.archived',
    entity: 'whatsapp_number',
    entityId: n.id,
    diff: { name: n.name, phone: n.phoneE164, routes: routes.length },
  })
  return { id: n.id, outcome: 'archived' }
}

/** BORRAR una bandeja (solo admin, confirmación explícita): se borra o se archiva. */
export async function deleteNumber(
  deps: ChannelDeps,
  scope: Scope,
  numberId: string,
): Promise<NumberDeleteResult> {
  const routes = await scope.db.read(async (tx) => {
    await getNumberRow(tx, numberId)
    return routesOf(tx, [numberId])
  })
  for (const r of routes) await providerDisconnect(deps, r, true)
  return scope.db.run(async (tx) => {
    const n = await getNumberRow(tx, numberId, { forUpdate: true })
    return retireNumber(tx, scope, n, await routesOf(tx, [numberId]))
  })
}

/** BORRAR una vía (solo admin, confirmación explícita). La bandeja y sus datos quedan. */
export async function deleteRoute(
  deps: ChannelDeps,
  scope: Scope,
  numberId: string,
  routeId: string,
): Promise<NumberDeleteResult> {
  const row = await scope.db.read((tx) => getRouteOf(tx, numberId, routeId))
  await providerDisconnect(deps, row, true)
  await scope.db.run(async (tx) => {
    await getNumberRow(tx, numberId, { forUpdate: true })
    const n = await moveActiveAway(tx, numberId, routeId)
    if (n?.activeChannelId === routeId) {
      await tx
        .update(whatsappNumbers)
        .set({ activeChannelId: null })
        .where(eq(whatsappNumbers.id, numberId))
    }
    await tx.delete(whatsappChannels).where(eq(whatsappChannels.id, routeId))
    await audit(tx, scope, {
      action: 'whatsapp_route.deleted',
      entity: 'whatsapp_channel',
      entityId: routeId,
      diff: { provider: row.provider, numberId },
    })
  })
  return { id: routeId, outcome: 'deleted' }
}
