import type { ChannelType } from '@inmobiliaria/contracts'
import { and, asc, eq, inArray, lte, type SQL, sql } from 'drizzle-orm'
import { leads, pendingMessages } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { ProviderError } from '../../integrations/whatsapp'
import { purgeAssistantTraces } from '../../modules/messaging/assistant-activity/trace'
import { enabledTenants } from '../../modules/messaging/automations'
import { automationRetryHold } from '../../modules/messaging/client-automations/retry-guard'
import { DB_MESSAGE_REF, markDelivery } from '../../modules/messaging/outbound'
import { activeConversation, botCtx, insertMessage } from '../../modules/messaging/store'
import { resolveChannel } from '../../modules/whatsapp/channels'
import { reportDeadLetter } from '../dead-letter'
import { HOUR, type JobDeps, MIN } from './shared'

// ---------------------------------------------------------------------------
// Cola de reintentos `pending_messages` (backoff 1/2/4/8/16 min, máx. N → dead)
// ---------------------------------------------------------------------------

export async function retryPendingMessages(
  deps: JobDeps,
): Promise<{ processed: number; resolved: number; dead: number }> {
  const now = deps.integrations.clock.now()
  const tenants = await deps.data.withSystem((tx) => enabledTenants(tx, 'retry_queue'))
  const out = { processed: 0, resolved: 0, dead: 0 }
  if (tenants.length === 0) return out
  const due = await deps.data.withSystem((tx) =>
    tx
      .update(pendingMessages)
      .set({ status: 'retrying' })
      .where(
        inArray(
          pendingMessages.id,
          tx
            .select({ id: pendingMessages.id })
            .from(pendingMessages)
            .where(
              and(
                eq(pendingMessages.status, 'pending'),
                lte(pendingMessages.nextRetryAt, now),
                inArray(
                  pendingMessages.tenantId,
                  tenants.map((t) => t.tenantId),
                ),
              ),
            )
            .orderBy(asc(pendingMessages.createdAt))
            .limit(20)
            .for('update', { skipLocked: true }),
        ),
      )
      .returning(),
  )
  for (const msg of due) {
    out.processed++
    // un proactivo del Empleado IA (seguimiento/encuesta) respeta la franja y la baja.
    if (msg.failureType !== 'log_conversation') {
      const hold = await automationRetryHold(deps, msg, now)
      if (hold) {
        await holdPending(deps, msg, hold)
        continue
      }
    }
    let retryCount = msg.retryCount + 1
    let ok = false
    let error = ''
    let providerId: string | null = null
    let sentVia: string | null = null
    try {
      if (msg.failureType === 'log_conversation' || msg.failureType === 'both') {
        if (msg.leadId) {
          await deps.data.withTenant(botCtx(msg.tenantId), async (tx) => {
            const conv = await activeConversation(tx, msg.tenantId, msg.leadId as string)
            await insertMessage(tx, {
              tenantId: msg.tenantId,
              conversationId: conv.id,
              leadId: msg.leadId as string,
              role: msg.role as 'user' | 'assistant',
              content: msg.content,
            })
          })
        }
        ok = true
      }
      if (msg.failureType === 'send_whatsapp' || msg.failureType === 'both') {
        // Canal del lead: un IGSID/PSID solo sale por SU cuenta de Instagram/página (nunca por
        // WhatsApp, aunque el canal original se haya borrado y `channel_id` quedara null).
        const [lead] = msg.leadId
          ? await deps.data.withSystem((tx) =>
              tx
                .select({ channel: leads.channel })
                .from(leads)
                .where(eq(leads.id, msg.leadId as string)),
            )
          : []
        const channelType = (lead?.channel ?? 'whatsapp') as ChannelType
        const channel =
          channelType !== 'whatsapp' && !msg.channelId
            ? null
            : await resolveChannel(deps, msg.tenantId, { channelId: msg.channelId, channelType })
        if (!channel) throw new Error('Canal no conectado')
        const res = await channel.provider.sendText(msg.phoneRaw, msg.content)
        providerId = res.messageId
        sentVia = channel.row.id
        ok = true
      }
    } catch (err) {
      ok = false
      error = errorMessage(err)
      // Instagram/Messenger fuera de ventana o destinatario inválido: reintentar no sirve.
      if (
        err instanceof ProviderError &&
        (err.code === 'outside_window' || err.code === 'invalid_recipient')
      ) {
        retryCount = msg.maxRetries
      }
    }
    const dbRef = msg.whatsappMessageId?.startsWith(DB_MESSAGE_REF)
      ? msg.whatsappMessageId.slice(DB_MESSAGE_REF.length)
      : null
    let status: 'resolved' | 'dead' | 'pending'
    if (ok) status = 'resolved'
    else if (retryCount >= msg.maxRetries) status = 'dead'
    else status = 'pending'
    await deps.data.withSystem((tx) =>
      tx
        .update(pendingMessages)
        .set({
          retryCount,
          status,
          lastError: ok ? `retry ${retryCount}: ok` : `retry ${retryCount}: ${error}`.slice(0, 500),
          ...(status === 'resolved' ? { resolvedAt: now } : {}),
          ...(status === 'pending'
            ? { nextRetryAt: new Date(now.getTime() + 2 ** retryCount * MIN) }
            : {}),
        })
        .where(eq(pendingMessages.id, msg.id)),
    )
    if (status === 'resolved') out.resolved++
    if (status === 'dead') {
      out.dead++
      // cola muerta visible en el monitor y avisada (sin el error a la inmobiliaria).
      await reportDeadLetter(deps, {
        source: 'retry_queue',
        kind: `pending_message:${msg.failureType}`,
        tenantId: msg.tenantId,
        error,
        ref: msg.id,
      })
    }
    if (dbRef && status !== 'pending')
      await markDelivery(deps, dbRef, ok ? 'sent' : 'failed', providerId, sentVia)
  }
  return out
}

/** reprogramado a la hora permitida (sin gastar intento) o descartado por la baja. */
async function holdPending(
  deps: JobDeps,
  msg: typeof pendingMessages.$inferSelect,
  hold: NonNullable<Awaited<ReturnType<typeof automationRetryHold>>>,
) {
  const dead = hold.kind === 'no_contact'
  await deps.data.withSystem((tx) =>
    tx
      .update(pendingMessages)
      .set(
        dead
          ? { status: 'dead', lastError: 'no sale: el cliente pidió no recibir mensajes' }
          : {
              status: 'pending',
              nextRetryAt: hold.until,
              lastError: 'reprogramado: fuera del horario permitido (Ley 2300)',
            },
      )
      .where(eq(pendingMessages.id, msg.id)),
  )
  const dbRef = msg.whatsappMessageId?.startsWith(DB_MESSAGE_REF)
    ? msg.whatsappMessageId.slice(DB_MESSAGE_REF.length)
    : null
  if (dead && dbRef) await markDelivery(deps, dbRef, 'failed', null, null)
}

// ---------------------------------------------------------------------------
// Mantenimiento: TTL de dedup, retención del outbox y de los registros del monitor
// ---------------------------------------------------------------------------

/** Ventana de reintentos de webhooks de Stripe (3 días) + margen. */
export const STRIPE_DEDUP_MIN_HOURS = 96

/**
 * se borra por LOTES (cada uno en su transacción corta): un DELETE único sobre millones de
 * filas bloqueaba mucho tiempo, inflaba el WAL y devolvía todos los ids en memoria. Tope por
 * corrida: lo que quede sigue en la siguiente (el trabajo es periódico).
 */
export const PURGE_BATCH = 5_000
export const PURGE_MAX_BATCHES = 100

async function purge(deps: JobDeps, table: SQL, where: SQL): Promise<number> {
  let total = 0
  for (let i = 0; i < PURGE_MAX_BATCHES; i++) {
    const n = await deps.data.withSystem(async (tx) => {
      const rows = await tx.execute<{ n: number }>(sql`
        with gone as (
          delete from ${table} where ctid in (select ctid from ${table} where ${where} limit ${PURGE_BATCH})
          returning 1)
        select count(*)::int as n from gone`)
      return Number(rows[0]?.n ?? 0)
    })
    total += n
    if (n < PURGE_BATCH) break
  }
  return total
}

export async function maintenanceCleanup(deps: JobDeps): Promise<{
  dedup: number
  outbox: number
  monitor: number
  aiUsage: number
  assistantTraces: number
}> {
  const now = deps.integrations.clock.now()
  const ttl = new Date(now.getTime() - deps.env.JOB_INBOUND_DEDUP_TTL_HOURS * HOUR)
  // Stripe reintenta un webhook hasta 3 días: sus ids se conservan al menos ese tiempo (5.7).
  const stripeTtl = new Date(
    now.getTime() - Math.max(deps.env.JOB_INBOUND_DEDUP_TTL_HOURS, STRIPE_DEDUP_MIN_HOURS) * HOUR,
  )
  const dedup = await purge(
    deps,
    sql`public.inbound_dedup`,
    sql`(provider <> 'stripe' and received_at < ${ttl.toISOString()}::timestamptz) or (provider = 'stripe' and received_at < ${stripeTtl.toISOString()}::timestamptz)`,
  )
  const outboxBefore = new Date(now.getTime() - deps.env.JOB_OUTBOX_RETENTION_DAYS * 24 * HOUR)
  const outbox = await purge(
    deps,
    sql`public.outbox_events`,
    sql`created_at < ${outboxBefore.toISOString()}::timestamptz and (processed_at is not null or dead_at is not null)`,
  )
  // Registros técnicos del pipeline (monitor): solo diagnóstico; llevan teléfonos (dato personal).
  const monitorBefore = new Date(
    now.getTime() - deps.env.JOB_MONITOR_LOG_RETENTION_DAYS * 24 * HOUR,
  )
  const monitor = await purge(
    deps,
    sql`public.monitor_process_logs`,
    sql`logged_at < ${monitorBefore.toISOString()}::timestamptz`,
  )
  // consumo de la IA por turno (los totales por mes de `ai_usage_monthly` se conservan).
  const usageBefore = new Date(now.getTime() - deps.env.AI_USAGE_RETENTION_DAYS * 24 * HOUR)
  const aiUsage = await purge(
    deps,
    sql`public.ai_usage_turns`,
    sql`occurred_at < ${usageBefore.toISOString()}::timestamptz`,
  )
  // trazas internas de los turnos del Empleado IA (90 días, ASSISTANT_TRACE_RETENTION_DAYS).
  const assistantTraces = await purgeAssistantTraces(deps, now)
  return { dedup, outbox, monitor, aiUsage, assistantTraces }
}
