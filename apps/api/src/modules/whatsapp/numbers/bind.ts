import { NUMBER_UNAVAILABLE_MESSAGE } from '@inmobiliaria/contracts'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { PG, pgErrorOf } from '../../../db/ops/pg-error'
import {
  conversations,
  messages,
  pendingMessages,
  whatsappChannels,
  whatsappNumbers,
} from '../../../db/schema'
import { toE164 } from '../../../integrations/whatsapp/phone'
import { auditSystem } from '../../../lib/audit'
import { AppError } from '../../../lib/errors'
import { type ChannelDeps, type ChannelRow, toRuntime } from '../channels/shared'
import { type NumberRow, publishNumber } from './shared'

/*
 * Identificación de una vía (CANALES-Y-BANDEJA.md §5.1): cuando una vía de WhatsApp conoce su
 * número E.164 (QR escaneado, Meta/Twilio verificados) se decide a qué bandeja pertenece.
 *   - En OTRA inmobiliaria (vigente)         → `unavailable`: error genérico, la vía se retira.
 *   - Su bandeja ya tiene OTRO número         → `mismatch`: se cierra la sesión de la vía.
 *   - Su bandeja ya tiene ESE número          → `same` (reconexión: nada nuevo).
 *   - Ninguna bandeja de aquí tiene el número → `identified`: la bandeja provisional lo toma.
 *   - Otra bandeja de aquí tiene el número    → `joined`: la vía se UNE a esa bandeja (aunque
 *     esté archivada: se desarchiva), la provisional se borra y, si ya había una vía de ese
 *     proveedor, la nueva la reemplaza (sus mensajes pasan a la nueva: nada se pierde). Si la
 *     bandeja ya tiene otra vía conectada activa, la nueva queda EN ESPERA y se pregunta cuál
 *     usar; si no, la nueva queda activa.
 * Corre con el rol de sistema (necesita ver otras inmobiliarias para la unicidad), filtrando
 * SIEMPRE por el tenant de la vía. Leads, conversaciones y mensajes nunca cambian de dueño.
 */

export type BindOutcome =
  | { kind: 'skipped' }
  | { kind: 'same'; numberId: string }
  | { kind: 'identified'; numberId: string }
  | { kind: 'joined'; numberId: string; routeChoiceNeeded: boolean }
  | { kind: 'unavailable' }
  | { kind: 'mismatch'; expected: string; got: string }

/** Error HTTP de una identificación rechazada (mismo texto para QR y Meta). */
export function bindError(outcome: BindOutcome): AppError | null {
  if (outcome.kind === 'unavailable') {
    return new AppError(409, 'CONFLICT', NUMBER_UNAVAILABLE_MESSAGE, {
      reason: 'number_unavailable',
    })
  }
  if (outcome.kind === 'mismatch') {
    return new AppError(
      409,
      'CONFLICT',
      `El WhatsApp vinculado (${outcome.got}) no es el número de esta bandeja (${outcome.expected}). Vincula ese número o crea otra bandeja.`,
      { reason: 'number_mismatch' },
    )
  }
  return null
}

const lockPhone = (tx: Tx, e164: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`wa_phone:${e164}`}, 0))`)

/** La vía `from` pasa a ser `to`: mensajes, conversaciones y reintentos apuntan a la nueva. */
async function repointRoute(tx: Tx, tenantId: string, from: string, to: string) {
  await tx
    .update(messages)
    .set({ channelId: to })
    .where(and(eq(messages.tenantId, tenantId), eq(messages.channelId, from)))
  await tx
    .update(conversations)
    .set({ lastInboundChannelId: to })
    .where(and(eq(conversations.tenantId, tenantId), eq(conversations.lastInboundChannelId, from)))
  await tx
    .update(pendingMessages)
    .set({ channelId: to })
    .where(and(eq(pendingMessages.tenantId, tenantId), eq(pendingMessages.channelId, from)))
}

interface BindTxResult {
  outcome: BindOutcome
  /** Vías a limpiar en el proveedor DESPUÉS del commit (reemplazadas o rechazadas). */
  cleanup: { row: ChannelRow; remove: boolean }[]
}

async function bindInTx(
  deps: ChannelDeps,
  tx: Tx,
  routeId: string,
  e164: string,
  actorUserId: string | null,
): Promise<BindTxResult> {
  const now = deps.integrations.clock.now()
  const [route] = await tx
    .select()
    .from(whatsappChannels)
    .where(eq(whatsappChannels.id, routeId))
    .for('update')
  if (!route?.numberId || route.channelType !== 'whatsapp') {
    return { outcome: { kind: 'skipped' }, cleanup: [] }
  }
  const tenantId = route.tenantId
  const [own] = await tx
    .select()
    .from(whatsappNumbers)
    .where(eq(whatsappNumbers.id, route.numberId))
    .for('update')
  if (!own) return { outcome: { kind: 'skipped' }, cleanup: [] }
  if (own.phoneE164 === e164 && !own.archivedAt) {
    return { outcome: { kind: 'same', numberId: own.id }, cleanup: [] }
  }
  const reject = async (outcome: BindOutcome, message: string, remove: boolean) => {
    const [row] = await tx
      .update(whatsappChannels)
      .set({
        status: 'error',
        lastError: message,
        phoneNumber: null,
        qrCode: null,
        // Número ajeno: la vía nunca quedó conectada de verdad (no cuenta como historial).
        ...(outcome.kind === 'unavailable' ? { connectedAt: null } : {}),
        updatedAt: now,
      })
      .where(eq(whatsappChannels.id, route.id))
      .returning()
    await auditSystem(tx, {
      tenantId,
      actorUserId,
      actorType: actorUserId ? 'user' : 'system',
      action: 'whatsapp_number.rejected',
      entity: 'whatsapp_channel',
      entityId: route.id,
      diff: { reason: outcome.kind },
    })
    return { outcome, cleanup: row ? [{ row, remove }] : [] }
  }
  if (own.phoneE164 && own.phoneE164 !== e164) {
    const outcome: BindOutcome = { kind: 'mismatch', expected: own.phoneE164, got: e164 }
    return reject(outcome, bindError(outcome)?.message ?? '', false)
  }
  await lockPhone(tx, e164)
  const [elsewhere] = await tx
    .select({ id: whatsappNumbers.id })
    .from(whatsappNumbers)
    .where(
      and(
        eq(whatsappNumbers.phoneE164, e164),
        isNull(whatsappNumbers.archivedAt),
        ne(whatsappNumbers.tenantId, tenantId),
      ),
    )
  if (elsewhere) return reject({ kind: 'unavailable' }, NUMBER_UNAVAILABLE_MESSAGE, true)

  const [target] = await tx
    .select()
    .from(whatsappNumbers)
    .where(
      and(
        eq(whatsappNumbers.tenantId, tenantId),
        eq(whatsappNumbers.phoneE164, e164),
        ne(whatsappNumbers.id, own.id),
      ),
    )
    .for('update')

  if (!target) {
    // La bandeja (provisional o archivada con su número) toma el número; si no tenía vía activa, esta.
    const [n] = await tx
      .update(whatsappNumbers)
      .set({
        phoneE164: e164,
        lastError: null,
        archivedAt: null,
        activeChannelId: own.activeChannelId ?? route.id,
        updatedAt: now,
      })
      .where(eq(whatsappNumbers.id, own.id))
      .returning()
    if (n) await publishNumber(tx, n, 'identified')
    await auditSystem(tx, {
      tenantId,
      actorUserId,
      actorType: actorUserId ? 'user' : 'system',
      action: 'whatsapp_number.identified',
      entity: 'whatsapp_number',
      entityId: own.id,
      diff: { routeId: route.id, provider: route.provider },
    })
    return { outcome: { kind: 'identified', numberId: own.id }, cleanup: [] }
  }

  // Unión a la bandeja existente del mismo número.
  const cleanup: BindTxResult['cleanup'] = []
  const siblings = await tx
    .select()
    .from(whatsappChannels)
    .where(eq(whatsappChannels.numberId, target.id))
  const replaced = siblings.find((s) => s.provider === route.provider)
  let activeId = target.activeChannelId
  if (replaced) {
    if (activeId === replaced.id) {
      await tx
        .update(whatsappNumbers)
        .set({ activeChannelId: null })
        .where(eq(whatsappNumbers.id, target.id))
      activeId = null
    }
    await repointRoute(tx, tenantId, replaced.id, route.id)
    await tx.delete(whatsappChannels).where(eq(whatsappChannels.id, replaced.id))
    cleanup.push({ row: replaced, remove: true })
  }
  if (own.activeChannelId === route.id) {
    await tx
      .update(whatsappNumbers)
      .set({ activeChannelId: null })
      .where(eq(whatsappNumbers.id, own.id))
  }
  await tx
    .update(whatsappChannels)
    .set({ numberId: target.id, updatedAt: now })
    .where(eq(whatsappChannels.id, route.id))
  // La bandeja provisional se borra si quedó sin vías (nunca tuvo número ni mensajes propios).
  const [rest] = await tx
    .select({ id: whatsappChannels.id })
    .from(whatsappChannels)
    .where(eq(whatsappChannels.numberId, own.id))
    .limit(1)
  const ownDeleted = !rest && !own.phoneE164
  if (ownDeleted) await tx.delete(whatsappNumbers).where(eq(whatsappNumbers.id, own.id))
  const activeRow = siblings.find((s) => s.id === activeId)
  const keepActive = Boolean(activeRow && activeRow.status === 'connected')
  const patch: Partial<NumberRow> = {
    archivedAt: null,
    activeChannelId: keepActive ? activeId : route.id,
    routePromptAt: keepActive ? now : null,
    isDefault: target.isDefault || (ownDeleted && own.isDefault),
    lastError: null,
    updatedAt: now,
  }
  const [n] = await tx
    .update(whatsappNumbers)
    .set(patch)
    .where(eq(whatsappNumbers.id, target.id))
    .returning()
  if (n) await publishNumber(tx, n, 'joined')
  await auditSystem(tx, {
    tenantId,
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'whatsapp_number.route_joined',
    entity: 'whatsapp_number',
    entityId: target.id,
    diff: {
      routeId: route.id,
      provider: route.provider,
      replacedRouteId: replaced?.id ?? null,
      unarchived: Boolean(target.archivedAt),
      onHold: keepActive,
    },
  })
  return {
    outcome: { kind: 'joined', numberId: target.id, routeChoiceNeeded: keepActive },
    cleanup,
  }
}

/** Limpia en el proveedor las vías reemplazadas o rechazadas (nunca bloquea). */
async function cleanupProvider(deps: ChannelDeps, items: BindTxResult['cleanup']) {
  for (const { row, remove } of items) {
    try {
      const provider = deps.integrations.providers(toRuntime(deps, row))
      await provider.disconnect()
      if (remove) await provider.remove()
    } catch (err) {
      deps.logger.warn({ err, channelId: row.id }, 'no se pudo limpiar la vía en el proveedor')
    }
  }
}

/**
 * Identifica la vía con el número que informó el proveedor y aplica la regla de unión. Se llama
 * cada vez que una vía de WhatsApp queda conectada con número conocido (webhook, sondeo,
 * conectar, probar): si ya era su número no hace nada.
 */
export async function bindRoute(
  deps: ChannelDeps,
  routeId: string,
  rawPhone: string | null | undefined,
  actorUserId: string | null = null,
): Promise<BindOutcome> {
  if (!rawPhone || rawPhone.startsWith('+lid')) return { kind: 'skipped' }
  const e164 = toE164(rawPhone)
  if (!e164) return { kind: 'skipped' }
  let result: BindTxResult
  try {
    result = await deps.data.withSystem((tx) => bindInTx(deps, tx, routeId, e164, actorUserId))
  } catch (err) {
    // Carrera con otra inmobiliaria que vinculó el mismo número a la vez (índice único).
    if (pgErrorOf(err)?.code === PG.uniqueViolation) {
      result = await deps.data.withSystem(async (tx) => {
        await tx
          .update(whatsappChannels)
          .set({ status: 'error', lastError: NUMBER_UNAVAILABLE_MESSAGE, phoneNumber: null })
          .where(eq(whatsappChannels.id, routeId))
        const [row] = await tx
          .select()
          .from(whatsappChannels)
          .where(eq(whatsappChannels.id, routeId))
        return { outcome: { kind: 'unavailable' }, cleanup: row ? [{ row, remove: true }] : [] }
      })
    } else throw err
  }
  await cleanupProvider(deps, result.cleanup)
  return result.outcome
}

/** Atajo: tras aplicar un estado, identifica la vía si quedó conectada con número. */
export async function bindIfConnected(
  deps: ChannelDeps,
  row: Pick<ChannelRow, 'id' | 'channelType' | 'status' | 'phoneNumber'>,
  actorUserId: string | null = null,
): Promise<BindOutcome> {
  if (row.channelType !== 'whatsapp' || row.status !== 'connected') return { kind: 'skipped' }
  return bindRoute(deps, row.id, row.phoneNumber, actorUserId)
}
