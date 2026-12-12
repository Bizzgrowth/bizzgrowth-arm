import { FIRST_REMINDER_HOURS } from '@inmobiliaria/contracts'
import { and, eq, gt, inArray, lte, notInArray, notLike, or, sql } from 'drizzle-orm'
import { appointments, leads, properties } from '../../db/schema'
import { formatWhen, templates } from '../../integrations/whatsapp'
import { safeTimezone } from '../../modules/appointments/rules'
import { readPublishedAssistantConfig } from '../../modules/assistant/runtime'
import { appendNote } from '../../modules/messaging/appointments'
import {
  type ReminderKind,
  type ReminderSkip,
  reminderDecision,
  reminderSchedule,
} from '../../modules/messaging/appointments/reminder-plan'
import { createEscalationDedup } from '../../modules/messaging/escalations'
import { leadAddressSql } from '../../modules/messaging/lead-address'
import { notify } from '../../modules/messaging/notifier'
import { botPropertyStatus, isAvailableStatus } from '../../modules/messaging/property-availability'
import { botCtx, leadContactLabel, staffRecipient, tenantInfo } from '../../modules/messaging/store'
import { resolveChannel } from '../../modules/whatsapp/channels'
import { kindLabel, remindClient, type SendOptions } from './reminder-client'
import { HOUR, type JobDeps } from './shared'

// ---------------------------------------------------------------------------
// Recordatorios de citas (asesor + cliente) — ASISTENTE-CONFIGURABLE.md §8: el
// PRIMERO (N h antes, con SÍ/NO) y el FINAL (M h antes); cuándo sale cada uno y si se omite por
// agendar muy cerca lo decide `reminder-plan.ts` (el mismo plan que ven el Empleado IA y el panel).
//
// Interruptor ÚNICO: el nodo «Recordatorios y confirmación» PUBLICADO;
// la automatización `reminders` se retiró de Configuración › Automatizaciones (en una inmobiliaria
// sin asistente publicado, su fila heredada siembra el nodo: `migrate.ts`). Cuándo: la franja
// de la Ley 2300 con festivos (`reminder-plan.ts`). Al cliente, además, el anti-spam de
// `client-notice.ts` (excluidos/opt-out, 2 por día, 3 por cita). Por Meta fuera de 24 h solo
// salen plantillas aprobadas (los recordatorios siempre son plantilla); por Instagram/Messenger
// solo dentro de 24 h (si no, el asesor recibe "aviso no entregado", notifier.ts).
//
// Si la propiedad dejó de estar `active`, no se recuerda al cliente: aviso al asesor y
// escalación `complex_question` alta (la cita no se cancela sola).
//
// (matriz de casos en ASISTENTE-CONFIGURABLE.md §24): nada sale si la cita dejó de estar
// activa o el cliente ya respondió NO (se revisa al reclamar, no solo al listar); si el job llega
// tarde (servidor caído) y ya pasó el momento, no sale y queda la nota «no salió a tiempo»; si al
// cliente no le llega (tope, franja, plantilla sin aprobar en Meta, canal caído), el asesor lo sabe.
// ---------------------------------------------------------------------------

const ACTIVE = ['scheduled', 'confirmed']
/** Marca de la nota «no salió a tiempo» (una sola vez por recordatorio). */
const missedMark = (kind: ReminderKind) => `${kindLabel(kind)} no salió a tiempo`
/** Hasta dónde mira el job: el primero puede salir hasta 48 h antes de su hora nominal (franja). */
const LOOKAHEAD = (FIRST_REMINDER_HOURS.max + 49) * HOUR

/** Inmobiliarias con alguna cita activa dentro de `LOOKAHEAD` sin todos sus recordatorios. */
function dueTenants(deps: JobDeps, now: Date): Promise<{ tenantId: string }[]> {
  return deps.data.withSystem((tx) =>
    tx
      .selectDistinct({ tenantId: appointments.tenantId })
      .from(appointments)
      .where(
        and(
          inArray(appointments.status, ACTIVE),
          gt(appointments.scheduledAt, now),
          lte(appointments.scheduledAt, new Date(now.getTime() + LOOKAHEAD)),
          or(eq(appointments.reminder24hSent, false), eq(appointments.reminder1hSent, false)),
        ),
      ),
  )
}

export async function sendReminders(deps: JobDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  let sent = 0
  for (const { tenantId } of await dueTenants(deps, now)) {
    sent += await tenantReminders(deps, tenantId, now)
  }
  return sent
}

async function tenantReminders(deps: JobDeps, tenantId: string, now: Date): Promise<number> {
  const setup = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const node = (await readPublishedAssistantConfig(tx, tenantId)).config.nodes.reminders
    const info = await tenantInfo(tx, tenantId)
    const due = await tx
      .select({
        id: appointments.id,
        scheduledAt: appointments.scheduledAt,
        createdAt: appointments.createdAt,
        rescheduledAt: appointments.rescheduledAt,
        firstSent: appointments.reminder24hSent,
        finalSent: appointments.reminder1hSent,
        clientConfirmation: appointments.clientConfirmation,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.tenantId, tenantId),
          inArray(appointments.status, ACTIVE),
          gt(appointments.scheduledAt, now),
          lte(appointments.scheduledAt, new Date(now.getTime() + LOOKAHEAD)),
          or(eq(appointments.reminder24hSent, false), eq(appointments.reminder1hSent, false)),
        ),
      )
    return { node, info, due }
  })
  const { node, info } = setup
  if (!node.enabled || !info) return 0
  const opts = { timeZone: safeTimezone(info.settings.timezone), country: info.settings.country }
  let sent = 0
  for (const a of setup.due) {
    // El cliente ya dijo que NO asiste (y la visita sigue agendada: `decline_cancels` apagado): el
    // asesor ya fue avisado; recordarle la visita no tiene sentido.
    // tampoco si pidió reprogramar (el Empleado IA y el asesor ya lo atienden).
    if (a.clientConfirmation === 'declined' || a.clientConfirmation === 'reschedule_requested') {
      continue
    }
    const schedule = reminderSchedule(a.scheduledAt, a.rescheduledAt ?? a.createdAt, node, opts)
    const kinds: [ReminderKind, boolean][] = [
      ['first', a.firstSent],
      ['final', a.finalSent],
    ]
    for (const [kind, done] of kinds) {
      const slot = schedule[kind]
      if (done || slot.skip === 'off') continue
      if (slot.skip || !slot.plan) {
        await markSkipped(deps, tenantId, a.id, kind, slot.skip ?? 'outside_hours')
        continue
      }
      const decision = reminderDecision(slot.plan, now, opts)
      if (decision === 'skip') {
        // Tenía momento, pero el job llegó tarde (servidor caído o atrasado): ya no tiene sentido.
        await markMissed(deps, tenantId, a.id, kind)
      } else if (decision === 'send') {
        // El SÍ/NO va en el primero; si el primero no salió (o no le llegó al cliente) y aún no
        // se pidió, va en el final.
        const askConfirmation =
          node.ask_confirmation && (kind === 'first' || a.clientConfirmation === 'not_requested')
        const ok = await sendOne(deps, tenantId, a.id, kind, {
          askConfirmation,
          offerReschedule: node.offer_reschedule,
          now,
          timezone: opts.timeZone,
          country: info.settings.country,
        })
        if (ok) sent++
      }
    }
  }
  return sent
}

const flagKey = (kind: ReminderKind) => (kind === 'first' ? 'reminder24hSent' : 'reminder1hSent')
const flagCol = (kind: ReminderKind) =>
  kind === 'first' ? appointments.reminder24hSent : appointments.reminder1hSent
/**
 * No sale: se marca (no se reintenta). Solo lo que no cupo en la franja deja la traza
 * `skipped_hours`; agendada muy cerca o encima del final es lo esperado (el panel lo muestra).
 */
async function markSkipped(
  deps: JobDeps,
  tenantId: string,
  id: string,
  kind: ReminderKind,
  reason: Exclude<ReminderSkip, 'off'>,
) {
  await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [row] = await tx
      .update(appointments)
      .set({ [flagKey(kind)]: true })
      .where(and(eq(appointments.id, id), eq(flagCol(kind), false)))
      .returning({ id: appointments.id })
    if (row && reason === 'outside_hours') {
      await appendNote(
        tx,
        id,
        `${kindLabel(kind)} no enviado al cliente (skipped_hours): no cabía en el horario permitido (Ley 2300).`,
      )
    }
  })
}

/**
 * No salió a tiempo: nota para el asesor UNA vez. La marca queda sin poner (el panel lo muestra
 * como «no salió a tiempo», `reminder-view.ts`); el job ya no lo envía porque pasó su ventana.
 */
async function markMissed(deps: JobDeps, tenantId: string, id: string, kind: ReminderKind) {
  const mark = missedMark(kind)
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .update(appointments)
      .set({
        notes: sql`concat_ws(E'\n', nullif(${appointments.notes}, ''), ${`${mark} (el envío se atrasó y la visita ya estaba muy cerca): no se envió.`}::text)`,
      })
      .where(
        and(
          eq(appointments.id, id),
          eq(flagCol(kind), false),
          or(sql`${appointments.notes} is null`, notLike(appointments.notes, `%${mark}%`)),
        ),
      ),
  )
}

async function sendOne(
  deps: JobDeps,
  tenantId: string,
  id: string,
  kind: ReminderKind,
  o: SendOptions,
): Promise<boolean> {
  // Reclamo atómico del flag: dos workers no envían el mismo recordatorio. La cita debe seguir
  // activa, futura y sin un NO del cliente AHORA (pudo cambiar después de listarla).
  const ctx = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [claimed] = await tx
      .update(appointments)
      .set({ [flagKey(kind)]: true, reminderSent: true })
      .where(
        and(
          eq(appointments.id, id),
          eq(flagCol(kind), false),
          inArray(appointments.status, ACTIVE),
          gt(appointments.scheduledAt, o.now),
          notInArray(appointments.clientConfirmation, ['declined', 'reschedule_requested']),
        ),
      )
      .returning({ id: appointments.id })
    if (!claimed) return null
    const [row] = await tx
      .select({
        appt: appointments,
        lead: {
          id: leads.id,
          name: leads.name,
          phone: leads.phone,
          // dirección de WhatsApp (teléfono o, con el número oculto, su LID/BSUID).
          address: leadAddressSql,
          channel: leads.channel,
          channelUserId: leads.channelUserId,
          channelHandle: leads.channelHandle,
          contactChannelId: leads.contactChannelId,
        },
        title: properties.title,
        address: properties.address,
        locationPrecision: properties.locationPrecision,
        zone: properties.zone,
        city: properties.city,
        propertyStatus: botPropertyStatus,
      })
      .from(appointments)
      .innerJoin(leads, eq(leads.id, appointments.leadId))
      .leftJoin(properties, eq(properties.id, appointments.propertyId))
      .where(eq(appointments.id, id))
    const info = await tenantInfo(tx, tenantId)
    const staff = row
      ? await staffRecipient(tx, tenantId, row.appt.assignedTo, info?.settings)
      : null
    return row ? { row, staff } : null
  })
  if (!ctx) return false
  const { row, staff } = ctx
  const when = formatWhen(row.appt.scheduledAt, o.timezone)
  const title = row.title ?? 'la propiedad'
  const clientName = row.lead.name ?? 'Cliente'
  const staffRecipientOf = staff
    ? { phone: staff.phone, name: staff.name, email: staff.email, type: staff.type }
    : null
  const channel = await resolveChannel(deps, tenantId)

  if (row.appt.propertyId && !isAvailableStatus(row.propertyStatus)) {
    const contact = leadContactLabel(row.lead)
    const detail = `La visita de ${clientName} (${contact}) a ${title} del ${when} sigue agendada, pero la propiedad ya no está activa (estado: ${row.propertyStatus ?? 'desconocido'}). No se envió recordatorio al cliente: cancela o reubica la visita.`
    await deps.data.withTenant(botCtx(tenantId), (tx) =>
      createEscalationDedup(
        tx,
        tenantId,
        {
          leadId: row.appt.leadId,
          propertyId: row.appt.propertyId,
          reason: 'complex_question',
          reasonDetail: detail,
          priority: 'high',
          origin: 'automatic',
        },
        o.now,
      ),
    )
    if (!staffRecipientOf) return false
    const r = await notify(deps, {
      tenantId,
      channel,
      recipient: staffRecipientOf,
      text: `⚠️ ${detail}`,
      related: { type: 'reminder', id },
      emailSubject: `Visita a una propiedad no disponible: ${title}`,
    })
    return r.whatsapp || r.email
  }

  let any = false
  if (staffRecipientOf) {
    const r = await notify(deps, {
      tenantId,
      channel,
      recipient: staffRecipientOf,
      template: templates.recordatorio(kind, {
        clientName,
        propertyTitle: title,
        when,
        address: row.address ?? '',
      }),
      related: { type: 'reminder', id },
      emailSubject: `Recordatorio de visita: ${when}`,
    })
    any ||= r.whatsapp || r.email
  }
  const clientDelivered = await remindClient(deps, tenantId, row, {
    ...o,
    kind,
    when,
    channel,
    staffPhone: staff?.phone ?? null,
    staff: staffRecipientOf,
  })
  any ||= clientDelivered
  if (!any) {
    // Nadie lo recibió (canal caído): se libera para el siguiente ciclo dentro de la ventana.
    await deps.data.withTenant(botCtx(tenantId), (tx) =>
      tx
        .update(appointments)
        .set({ [flagKey(kind)]: false })
        .where(eq(appointments.id, id)),
    )
  }
  return any
}
