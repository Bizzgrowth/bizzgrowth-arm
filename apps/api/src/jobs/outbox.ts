import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import type { AppDeps } from '../context'
import { conversations, escalations, leads, outboxEvents, properties, users } from '../db/schema'
import { errorMessage } from '../integrations/http'
import { templates } from '../integrations/whatsapp'
import type { DomainEventMap, DomainEventType } from '../lib/domain-events'
import { sendLeadQuotaAlert } from '../modules/billing/lead-quota'
import { processDocument } from '../modules/documents/rag'
import { enqueueExternalSync } from '../modules/external-sync/enqueue'
import { importBatchFollowups, requestImportJob } from '../modules/imports/followups'
import { purgeContactAvatarFiles } from '../modules/inbox/avatar-cleanup'
import {
  escalateFromAppointment,
  noticeAppointmentCancelled,
  noticeAppointmentConfirmed,
  noticeAppointmentCreated,
  noticeAppointmentRescheduled,
  noticeClientConfirmed,
  noticeClientDeclined,
} from '../modules/messaging/appointments'
import { sendAvailabilityInquiry } from '../modules/messaging/availability-inquiry'
import { withKeyLock } from '../modules/messaging/locks'
import { sendManualReply } from '../modules/messaging/manual-reply'
import { alreadyNotified, notify } from '../modules/messaging/notifier'
import { resumePendingTurn } from '../modules/messaging/pipeline/resume'
import {
  botCtx,
  leadContactLabel,
  setBotPaused,
  staffRecipient,
  tenantInfo,
} from '../modules/messaging/store'
import { noticeOwnerReserved } from '../modules/properties/reserved-notice'
import { noticePropertyUnavailable } from '../modules/properties/unavailable-notice'
import { fanOutWebhooks, sendEndpointDisabledNotice } from '../modules/webhooks-out/dispatcher'
import { publishEvent } from '../realtime/hub'
import type { JobDeps } from './automations'
import { reportDeadLetter } from './dead-letter'

/*
 * Despachador del outbox transaccional (`outbox_events`, ver lib/domain-events.ts).
 *  - Reclama lotes con `FOR UPDATE SKIP LOCKED` y un arrendamiento (available_at + 5 min) →
 *    varios workers no procesan el mismo evento.
 *  - Éxito → `processed_at`; error → reintento con backoff exponencial (5 s · 2^n, máx. 30 min);
 *    tras JOB_OUTBOX_MAX_ATTEMPTS → `dead_at` (dead-letter, queda para diagnóstico) y,
 *    registro en el monitor + aviso (`dead-letter.ts`).
 *  - Despierta con LISTEN `outbox_events` (trigger AFTER INSERT) y sondea cada JOB_OUTBOX_POLL_MS.
 */

export type OutboxHandler<T extends DomainEventType> = (
  deps: JobDeps,
  tenantId: string,
  payload: DomainEventMap[T],
) => Promise<void>

export type OutboxHandlers = { [K in DomainEventType]: OutboxHandler<K> }

const nothing = async () => {}

export const outboxHandlers: OutboxHandlers = {
  'appointment.created': async (deps, tenantId, p) => {
    await withKeyLock(deps, `appt-notice:${p.appointmentId}`, () =>
      noticeAppointmentCreated(deps, tenantId, p.appointmentId, p.source),
    )
  },
  'appointment.confirmed': (deps, tenantId, p) =>
    noticeAppointmentConfirmed(deps, tenantId, p.appointmentId, p.by),
  'appointment.cancelled': (deps, tenantId, p) =>
    noticeAppointmentCancelled(deps, tenantId, p.appointmentId, p.by, p.reason ?? 'Sin motivo', {
      late: p.late,
    }),
  'appointment.completed': nothing,
  'appointment.no_show': nothing,
  'appointment.rescheduled': (deps, tenantId, p) =>
    noticeAppointmentRescheduled(
      deps,
      tenantId,
      p.appointmentId,
      p.previousScheduledAt,
      p.requiresApproval,
      p.source,
      p.previousStatus,
    ),
  'appointment.client_declined': (deps, tenantId, p) =>
    noticeClientDeclined(deps, tenantId, p.appointmentId, p.note, p.reschedule === true),
  'appointment.client_confirmed': (deps, tenantId, p) =>
    noticeClientConfirmed(deps, tenantId, p.appointmentId),
  'appointment.escalated': (deps, tenantId, p) =>
    escalateFromAppointment(deps, tenantId, p.appointmentId, p.reason),
  'availability.inquiry_requested': async (deps, tenantId, p) => {
    await sendAvailabilityInquiry(deps, tenantId, p.inquiryId)
  },

  // Sin efecto propio (los webhooks salen por el fan-out de `dispatchOutbox`).
  'lead.created': nothing,
  'lead.status_changed': nothing,
  // borra del almacenamiento los archivos del titular suprimido (idempotente).
  'lead.suppressed': async (deps, _tenantId, p) => {
    for (const key of p.files) await deps.storage.delete(key)
  },
  // archivos de la foto de perfil de un lead borrado o unido (idempotente).
  'contact_avatar.purge': async (deps, tenantId, p) => {
    await purgeContactAvatarFiles(deps, tenantId, p)
  },
  'billing.lead_quota_alert': (deps, tenantId, p) => sendLeadQuotaAlert(deps, tenantId, p),
  'webhook.endpoint_disabled': (deps, tenantId, p) => sendEndpointDisabledNotice(deps, tenantId, p),

  'escalation.created': async (deps, tenantId, p) => {
    if (p.deduplicated) return
    const ctx = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      const [row] = await tx
        .select({
          esc: escalations,
          leadName: leads.name,
          leadPhone: leads.phone,
          leadChannel: leads.channel,
          leadHandle: leads.channelHandle,
          title: properties.title,
        })
        .from(escalations)
        .leftJoin(leads, eq(leads.id, escalations.leadId))
        .leftJoin(properties, eq(properties.id, escalations.propertyId))
        .where(eq(escalations.id, p.escalationId))
      const info = await tenantInfo(tx, tenantId)
      const staff = row
        ? await staffRecipient(tx, tenantId, row.esc.assignedTo, info?.settings)
        : null
      return { row, info, staff }
    })
    if (!ctx.row || !ctx.staff) return
    if (await alreadyNotified(deps, tenantId, p.escalationId, 'escalacion_humano', ctx.staff.phone))
      return
    if (
      await alreadyNotified(deps, tenantId, p.escalationId, 'escalacion_propiedad', ctx.staff.phone)
    )
      return
    const e = ctx.row.esc
    const detail = [e.ticketNumber, e.reasonDetail ?? e.reason].filter(Boolean).join(' · ')
    const isProperty =
      Boolean(e.problemCategory) || (e.reason === 'complaint' && Boolean(e.propertyId))
    const tpl = isProperty
      ? templates.escalacionPropiedad({
          clientName: ctx.row.leadName ?? e.reporterName ?? 'Cliente',
          clientPhone: leadContactLabel({
            phone: ctx.row.leadPhone,
            channel: ctx.row.leadChannel ?? 'whatsapp',
            channelHandle: ctx.row.leadHandle,
          }),
          propertyTitle: ctx.row.title ?? 'Sin propiedad',
          detail,
          priority: e.priority,
        })
      : templates.escalacionHumano({
          clientName: ctx.row.leadName ?? e.reporterName ?? 'Cliente',
          clientPhone: leadContactLabel({
            phone: ctx.row.leadPhone,
            channel: ctx.row.leadChannel ?? 'whatsapp',
            channelHandle: ctx.row.leadHandle,
          }),
          detail,
          priority: e.priority,
        })
    await notify(deps, {
      tenantId,
      recipient: {
        phone: ctx.staff.phone,
        name: ctx.staff.name,
        email: ctx.staff.email,
        type: ctx.staff.type,
      },
      template: tpl,
      related: { type: 'escalation', id: p.escalationId },
      emailSubject: ctx.info?.settings.notifications.email_on_escalation
        ? `Escalación ${e.ticketNumber ?? ''}: ${ctx.row.leadName ?? 'cliente'} necesita atención`
        : undefined,
    })
  },

  'escalation.assigned': async (deps, tenantId, p) => {
    const ctx = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      const [esc] = await tx.select().from(escalations).where(eq(escalations.id, p.escalationId))
      const [user] = await tx.select().from(users).where(eq(users.id, p.assignedTo))
      return { esc, user }
    })
    if (!ctx.esc || !ctx.user) return
    await notify(deps, {
      tenantId,
      recipient: {
        phone: ctx.user.phone,
        name: ctx.user.fullName,
        email: ctx.user.email,
        type: 'agent',
      },
      text: `📌 Se te asignó la escalación ${ctx.esc.ticketNumber ?? ''}: ${ctx.esc.reasonDetail ?? ctx.esc.reason}`,
      related: { type: 'escalation', id: p.escalationId },
      emailSubject: `Escalación asignada ${ctx.esc.ticketNumber ?? ''}`,
      personal: true,
    })
  },

  'escalation.resolved': async (deps, tenantId, p) => {
    if (!p.unpauseBot) return
    const resumed = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      const ids: string[] = []
      const [esc] = await tx.select().from(escalations).where(eq(escalations.id, p.escalationId))
      if (!esc?.leadId) return ids
      const convs = await tx
        .select()
        .from(conversations)
        .where(and(eq(conversations.leadId, esc.leadId), eq(conversations.botPaused, true)))
      for (const conv of convs) {
        // una conversación TOMADA por una persona tampoco se reanuda sola.
        if (conv.botPausedReason === 'manual' || conv.takenBy) continue
        await setBotPaused(tx, conv, false, null)
        if (conv.status === 'escalated') {
          await tx
            .update(conversations)
            .set({ status: 'active' })
            .where(eq(conversations.id, conv.id))
        }
        ids.push(conv.id)
      }
      return ids
    })
    // quien resolvió la escalación le devolvió el chat: atiende lo que quedó pendiente.
    for (const id of resumed) await resumePendingTurn(deps, tenantId, id)
  },

  // Sin efecto externo (el tiempo real ya lo emite el módulo que pausa/reanuda).
  'lead.bot_paused': nothing,
  // si lo reactivó una persona, el Empleado IA atiende lo que el cliente dejó pendiente.
  'lead.bot_unpaused': async (deps, tenantId, p) => {
    if (p.by === 'team' && p.conversationId) {
      await resumePendingTurn(deps, tenantId, p.conversationId)
    }
  },

  // por la vía activa del número del cliente, con la ventana (messaging/manual-reply.ts).
  'message.outbound_requested': (deps, tenantId, p) => sendManualReply(deps, tenantId, p),

  'document.uploaded': (deps, tenantId, p) => processDocument(deps, tenantId, p.documentId),

  // Aviso al asesor con sus citas futuras afectadas (no se cancelan solas).
  // al pasar a «Reservada», además, un aviso al propietario (una vez por reserva).
  'property.deactivated': async (deps, tenantId, p) => {
    if (p.status === 'reserved') await noticeOwnerReserved(deps, tenantId, p)
    await noticePropertyUnavailable(deps, tenantId, p)
  },
  // Wasi/Notion → trabajo `external-sync` con debounce (nada externo aquí).
  'external_sync.requested': (deps, tenantId, p) =>
    enqueueExternalSync(deps, { tenantId, entity: p.entity, entityId: p.entityId }),
  // importación masiva (trabajo por importación; efectos agrupados por lote).
  'import.requested': (deps, tenantId, p) => requestImportJob(deps, tenantId, p),
  'import.batch_committed': (deps, tenantId, p) => importBatchFollowups(deps, tenantId, p),
  // el bot NO necesita aviso (lee el puntero de la publicada en cada turno y la caché es
  // por id de versión, inmutable: nada que invalidar en ninguna réplica). Solo se avisa en tiempo
  // real a los paneles abiertos (recurso `assistant`: solo admins) para que recarguen el estado.
  'assistant.published': (deps, tenantId, p) =>
    deps.data.withTenant(botCtx(tenantId), (tx) =>
      publishEvent(tx, tenantId, 'assistant.published', {
        versionId: p.versionId,
        number: p.number,
        source: p.source,
      }),
    ),
}

/**
 * Respuesta manual del panel a un cliente de Instagram/Messenger: por SU canal (la cuenta o
 * página por la que escribió). < 24 h → normal; 24 h–7 días → `HUMAN_AGENT` (es una persona);
 * > 7 días → no se envía: `failed` + nota de sistema en la conversación con el motivo.
 */
export function backoffMs(attempts: number): number {
  return Math.min(30 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1))
}

/** Procesa un lote del outbox. Devuelve cuántos eventos se intentaron. */
export async function dispatchOutbox(
  deps: JobDeps,
  opts: { limit?: number; handlers?: Partial<OutboxHandlers> } = {},
): Promise<{ processed: number; failed: number; dead: number }> {
  const now = deps.integrations.clock.now()
  const handlers = { ...outboxHandlers, ...opts.handlers } as OutboxHandlers
  const batch = await deps.data.withSystem((tx) =>
    tx
      .update(outboxEvents)
      .set({
        attempts: sql`${outboxEvents.attempts} + 1`,
        availableAt: new Date(now.getTime() + 5 * 60_000),
      })
      .where(
        inArray(
          outboxEvents.id,
          tx
            .select({ id: outboxEvents.id })
            .from(outboxEvents)
            .where(
              and(
                isNull(outboxEvents.processedAt),
                isNull(outboxEvents.deadAt),
                lte(outboxEvents.availableAt, now),
              ),
            )
            .orderBy(outboxEvents.availableAt)
            .limit(opts.limit ?? 20)
            .for('update', { skipLocked: true }),
        ),
      )
      .returning(),
  )
  const out = { processed: 0, failed: 0, dead: 0 }
  for (const ev of batch) {
    const handler = handlers[ev.type as DomainEventType] as
      | OutboxHandler<DomainEventType>
      | undefined
    try {
      if (!handler) throw new Error(`Evento sin manejador: ${ev.type}`)
      // Webhooks salientes del tenant: idempotente, un reintento del evento no duplica.
      await fanOutWebhooks(deps, ev)
      await handler(deps, ev.tenantId, ev.payload as DomainEventMap[DomainEventType])
      await deps.data.withSystem((tx) =>
        tx
          .update(outboxEvents)
          .set({ processedAt: deps.integrations.clock.now(), lastError: null })
          .where(eq(outboxEvents.id, ev.id)),
      )
      out.processed++
    } catch (err) {
      const msg = errorMessage(err)
      const dead = ev.attempts >= deps.env.JOB_OUTBOX_MAX_ATTEMPTS
      await deps.data.withSystem((tx) =>
        tx
          .update(outboxEvents)
          .set(
            dead
              ? { deadAt: now, lastError: msg }
              : { lastError: msg, availableAt: new Date(now.getTime() + backoffMs(ev.attempts)) },
          )
          .where(eq(outboxEvents.id, ev.id)),
      )
      if (dead) {
        out.dead++
        // monitor del panel + aviso a la plataforma (y a la inmobiliaria si le afecta).
        await reportDeadLetter(deps, {
          source: 'outbox',
          kind: ev.type,
          tenantId: ev.tenantId,
          error: msg,
          ref: ev.id,
        })
      } else {
        out.failed++
        deps.logger.warn(
          { eventId: ev.id, type: ev.type, error: msg },
          'evento del outbox falló; se reintentará',
        )
      }
    }
  }
  return out
}

/** Bucle del despachador: sondeo + LISTEN. Devuelve la función de parada. */
export function startOutboxLoop(deps: JobDeps & Pick<AppDeps, 'dbs'>): () => Promise<void> {
  let stopped = false
  let running = false
  let again = false
  const tick = async () => {
    if (stopped) return
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        const r = await dispatchOutbox(deps)
        if (r.processed + r.failed + r.dead >= 20) again = true
      } while (again && !stopped)
    } catch (err) {
      deps.logger.error({ err }, 'despachador del outbox falló')
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => void tick(), deps.env.JOB_OUTBOX_POLL_MS)
  let unlisten: (() => Promise<void>) | null = null
  const client = (deps.dbs.admin as unknown as { $client?: import('postgres').Sql }).$client
  client
    ?.listen('outbox_events', () => void tick())
    .then((sub) => {
      unlisten = () => sub.unlisten()
    })
    .catch((err) => deps.logger.warn({ err }, 'LISTEN outbox_events no disponible; solo sondeo'))
  void tick()
  return async () => {
    stopped = true
    clearInterval(timer)
    await unlisten?.()
  }
}
