import { eq } from 'drizzle-orm'
import { appointments } from '../../../db/schema'
import { formatWhen, templates } from '../../../integrations/whatsapp'
import { createEscalationDedup } from '../escalations'
import { alreadyNotified, type NotifierDeps, notify } from '../notifier'
import { isAvailableStatus } from '../property-availability'
import { botCtx, leadContactLabel, staffRecipient, tenantInfo } from '../store'
import { notifyClientGuarded } from './client-notice'
import { noticeLateCancellation } from './late-cancel-notice'
import {
  cancelledStaffText,
  newAppointmentText,
  ownerConfirmedStaffText,
  rescheduledStaffText,
  staffLinks,
} from './staff-text'
import { type AppointmentDetail, loadAppointment } from './store'

// Notificaciones de citas (idempotentes por cita + plantilla + destinatario): creada, cancelada,
// reprogramada, escalada y confirmada. lo que se le escribe al CLIENTE por un cambio del
// equipo o del propietario pasa por el anti-spam (`client-notice.ts`: franja Ley 2300, excluidos,
// 2 por día, 3 por cita); si no se puede, el asesor recibe el texto para avisarle él.

type Advisor = Awaited<ReturnType<typeof staffRecipient>>

/**
 * Aviso al cliente de un cambio en su cita (anti-spam completo). va como la plantilla
 * `cita_cambio` (por Meta vale fuera de las 24 h); en los demás canales sale el mismo `text`.
 */
function tellClient(
  deps: NotifierDeps,
  tenantId: string,
  detail: AppointmentDetail,
  info: NonNullable<Awaited<ReturnType<typeof tenantInfo>>>,
  advisor: Advisor,
  text: string,
  change: { title: string; when: string; what: string },
) {
  return notifyClientGuarded(deps, {
    tenantId,
    appointmentId: detail.appt.id,
    lead: detail.lead,
    timezone: info.settings.timezone,
    country: info.settings.country,
    text,
    template: templates.citaCambio({
      clientName: detail.lead.name ?? 'Cliente',
      propertyTitle: change.title,
      change: change.what,
      when: change.when,
      text,
    }),
    advisor: advisor
      ? { phone: advisor.phone, name: advisor.name, email: advisor.email, type: advisor.type }
      : null,
    // fuera de la franja se reprograma mientras la cita siga en este estado.
    appointment: {
      status: detail.appt.status,
      scheduledAt: detail.appt.scheduledAt.toISOString(),
    },
  })
}

/** Cita, datos de la inmobiliaria y su asesor (o el contacto para visitas del inmueble). */
export async function appointmentNoticeContext(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
) {
  return deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const detail = await loadAppointment(tx, appointmentId)
    const info = await tenantInfo(tx, tenantId)
    const advisor = detail
      ? await staffRecipient(
          tx,
          tenantId,
          detail.appt.assignedTo ?? detail.property?.contactForVisits,
          info?.settings,
        )
      : null
    return { detail, info, advisor }
  })
}

export interface AppointmentNoticeResult {
  whatsapp_sent: boolean
  email_sent: boolean
  owner_notified: boolean
  /** false si la propiedad de la cita ya no está activa (no se pidió aprobación al propietario). */
  property_available: boolean
}

/** Cita creada: asesor (`cita_agendada`), propietario si requiere aprobación (botones) y cliente si es manual. */
export async function noticeAppointmentCreated(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
  source: 'bot' | 'manual',
): Promise<AppointmentNoticeResult | null> {
  const { detail, info, advisor } = await appointmentNoticeContext(deps, tenantId, appointmentId)
  if (!detail || !info) return null
  const tz = info.settings.timezone
  const when = formatWhen(detail.appt.scheduledAt, tz)
  // Una propiedad que dejó de estar activa no se le pide aprobar al propietario.
  const propertyAvailable = !detail.property || isAvailableStatus(detail.property.status)
  const out: AppointmentNoticeResult = {
    whatsapp_sent: false,
    email_sent: false,
    owner_notified: false,
    property_available: propertyAvailable,
  }
  const title = detail.property?.title ?? 'Sin propiedad'

  if (
    advisor &&
    !(await alreadyNotified(deps, tenantId, appointmentId, 'cita_agendada', advisor.phone))
  ) {
    const r = await notify(deps, {
      tenantId,
      recipient: {
        phone: advisor.phone,
        name: advisor.name,
        email: advisor.email,
        type: advisor.type,
      },
      // por Evolution, el formato del equipo (estado, quién la agendó y enlaces).
      template: {
        ...templates.citaAgendada({
          clientName: detail.lead.name ?? 'Cliente',
          clientPhone: leadContactLabel(detail.lead),
          propertyTitle: title,
          when,
          notes: detail.appt.notes ?? '',
        }),
        fallbackText: newAppointmentText({
          detail,
          title,
          when,
          source,
          links: await staffLinks(deps, tenantId, detail, info.slug),
          template: info.settings.notifications.staff_texts.appointment_created,
        }),
      },
      related: { type: 'appointment', id: appointmentId },
      emailSubject: info.settings.notifications.email_on_appointment
        ? `Nueva cita: ${detail.lead.name ?? 'Cliente'} — ${when}`
        : undefined,
    })
    out.whatsapp_sent = r.whatsapp
    out.email_sent = r.email
  }

  if (
    detail.appt.status === 'pending_approval' &&
    detail.owner &&
    !detail.appt.ownerNotifiedAt &&
    propertyAvailable
  ) {
    const r = await notify(deps, {
      tenantId,
      recipient: {
        phone: detail.owner.phone,
        name: detail.owner.name,
        email: detail.owner.email,
        type: 'client',
      },
      template: templates.citaVisitaPropietario({
        propertyTitle: title,
        address: detail.property?.address ?? '',
        when,
        clientName: detail.lead.name ?? 'Cliente',
        clientPhone: leadContactLabel(detail.lead),
        notes: detail.appt.notes ?? '',
        appointmentId,
      }),
      related: { type: 'appointment', id: appointmentId },
    })
    if (r.whatsapp) {
      out.owner_notified = true
      await deps.data.withTenant(botCtx(tenantId), (tx) =>
        tx
          .update(appointments)
          .set({ ownerNotifiedAt: new Date() })
          .where(eq(appointments.id, appointmentId)),
      )
    }
  }

  if (source === 'manual') {
    await tellClient(
      deps,
      tenantId,
      detail,
      info,
      advisor,
      `📅 Tu visita a *${title}* quedó agendada para el ${when}. ¡Te esperamos!`,
      { title, when, what: 'quedó agendada' },
    )
  }
  return out
}

/**
 * Cita cancelada: asesor y propietario (`cita_cancelada`), y el cliente si no canceló él.
 * la cancelación TARDÍA (del cliente o del propietario) agrega un aviso interno al asesor y,
 * según el nodo Recordatorios (`late_cancel_notify`), al admin; la del propietario abre además
 * una escalación alta. Un NO al recordatorio de 24 h no es tardía.
 */
export async function noticeAppointmentCancelled(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
  by: 'owner' | 'agent' | 'client' | 'system',
  reason: string,
  opts: { late?: boolean } = {},
) {
  const { detail, info, advisor } = await appointmentNoticeContext(deps, tenantId, appointmentId)
  if (!detail || !info) return
  const when = formatWhen(detail.appt.scheduledAt, info.settings.timezone)
  const title = detail.property?.title ?? 'Sin propiedad'
  const tpl = templates.citaCancelada({
    propertyTitle: title,
    when,
    clientName: detail.lead.name ?? 'Cliente',
    clientPhone: leadContactLabel(detail.lead),
    reason,
  })
  if (
    advisor &&
    !(await alreadyNotified(deps, tenantId, appointmentId, 'cita_cancelada', advisor.phone))
  ) {
    await notify(deps, {
      tenantId,
      recipient: {
        phone: advisor.phone,
        name: advisor.name,
        email: advisor.email,
        type: advisor.type,
      },
      template: {
        ...tpl,
        // el texto del aviso al equipo es el de la inmobiliaria (o el de siempre).
        fallbackText: cancelledStaffText({
          lead: detail.lead,
          title,
          when,
          reason,
          links: await staffLinks(deps, tenantId, detail, info.slug),
          template: info.settings.notifications.staff_texts.appointment_cancelled,
        }),
      },
      related: { type: 'appointment', id: appointmentId },
      emailSubject: `Cita cancelada: ${title} — ${when}`,
    })
  }
  if (detail.owner && by !== 'owner' && detail.appt.ownerNotifiedAt) {
    if (
      !(await alreadyNotified(deps, tenantId, appointmentId, 'cita_cancelada', detail.owner.phone))
    ) {
      await notify(deps, {
        tenantId,
        recipient: { phone: detail.owner.phone, name: detail.owner.name, type: 'client' },
        template: tpl,
        related: { type: 'appointment', id: appointmentId },
      })
    }
  }
  if (by === 'agent' || by === 'system') {
    await tellClient(
      deps,
      tenantId,
      detail,
      info,
      advisor,
      clientCancellationText({
        title,
        when,
        reason,
        propertyUnavailable: Boolean(detail.property && !isAvailableStatus(detail.property.status)),
      }),
      { title, when, what: 'fue cancelada' },
    )
  }
  if (opts.late && (by === 'client' || by === 'owner')) {
    await noticeLateCancellation(deps, tenantId, detail, { when, title, by, reason, advisor })
  }
}

const UNAVAILABLE_REASON = /no est[áa] disponible|vendid|arrendad|retirad|inactiv/i

/**
 * Mensaje al cliente cuando el equipo (o el sistema) cancela su visita. Si la propiedad ya no
 * está disponible no tiene sentido "reprogramar": se ofrece buscar opciones similares.
 */
export function clientCancellationText(a: {
  title: string
  when: string
  reason: string | null | undefined
  propertyUnavailable: boolean
}): string {
  const reason = a.reason && a.reason !== 'Sin motivo' ? a.reason.trim() : ''
  if (a.propertyUnavailable || UNAVAILABLE_REASON.test(reason)) {
    return `Tu visita a *${a.title}* del ${a.when} fue cancelada porque la propiedad ya no está disponible. Si quieres, te ayudo a buscar opciones similares 🏡`
  }
  return `Tu visita a *${a.title}* del ${a.when} fue cancelada. ${reason ? `Motivo: ${reason}. ` : ''}Un asesor te contactará para reprogramarla.`
}

/**
 * Cita reprogramada (5.7): aviso al asesor y al cliente con la hora anterior y la nueva. Si la
 * nueva hora requiere aprobación del propietario, el cliente sabe que falta su confirmación
 * (la solicitud al propietario la envía `appointment.created`).
 */
export async function noticeAppointmentRescheduled(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
  previousScheduledAt: string,
  requiresApproval: boolean,
  source: 'client' | 'staff' | 'owner' = 'staff',
  previousStatus?: string,
) {
  const { detail, info, advisor } = await appointmentNoticeContext(deps, tenantId, appointmentId)
  if (!detail || !info) return
  if (!['scheduled', 'confirmed', 'pending_approval'].includes(detail.appt.status)) return
  const tz = info.settings.timezone
  const when = formatWhen(detail.appt.scheduledAt, tz)
  const before = formatWhen(new Date(previousScheduledAt), tz)
  const title = detail.property?.title ?? 'la propiedad'
  const client = detail.lead.name ?? 'Cliente'
  if (advisor) {
    await notify(deps, {
      tenantId,
      recipient: {
        phone: advisor.phone,
        name: advisor.name,
        email: advisor.email,
        type: advisor.type,
      },
      text: rescheduledStaffText({
        lead: detail.lead,
        title,
        before,
        when,
        byClient: source === 'client',
        state: confirmationLine(
          requiresApproval,
          previousStatus,
          detail.appt.status,
          source,
        ).trim(),
        links: await staffLinks(deps, tenantId, detail, info.slug),
        template: info.settings.notifications.staff_texts.appointment_rescheduled,
      }),
      related: { type: 'appointment', id: appointmentId },
      emailSubject: info.settings.notifications.email_on_appointment
        ? `Cita reprogramada: ${client} — ${when}`
        : undefined,
    })
  }
  // Desde el chat la IA ya se lo confirmó en la conversación: no se le escribe otra vez.
  if (source === 'client') return
  await tellClient(
    deps,
    tenantId,
    detail,
    info,
    advisor,
    requiresApproval
      ? `🔁 Tu visita a *${title}* se movió al ${when}. Estamos esperando la confirmación del propietario y te avisaremos.`
      : `🔁 Tu visita a *${title}* quedó reprogramada para el ${when}. ¡Te esperamos!`,
    {
      title,
      when,
      what: requiresApproval ? 'se movió (falta la confirmación)' : 'quedó reprogramada',
    },
  )
}

/** qué pasó con la confirmación al moverla (la de antes era para la hora anterior). */
export function confirmationLine(
  requiresApproval: boolean,
  previousStatus: string | undefined,
  status: string,
  source: 'client' | 'staff' | 'owner',
): string {
  if (requiresApproval) return ' Pendiente de aprobación del propietario.'
  if (status === 'confirmed') {
    return source === 'client'
      ? ' Quedó confirmada automáticamente (la agenda validó el horario).'
      : ' Sigue confirmada.'
  }
  return previousStatus === 'confirmed'
    ? ' ⚠️ Estaba confirmada para la hora anterior: vuelve a confirmarla.'
    : ' Pendiente de confirmar.'
}

/**
 * Cita escalada por un asesor (5.7): abre (o deduplica) una escalación de prioridad alta para
 * el lead con el motivo, de modo que aparezca en Escalaciones y avise al responsable
 * (`escalation.created`).
 */
export async function escalateFromAppointment(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
  reason: string | null,
) {
  await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const detail = await loadAppointment(tx, appointmentId)
    if (!detail) return
    const when = formatWhen(
      detail.appt.scheduledAt,
      (await tenantInfo(tx, tenantId))?.settings.timezone ?? 'America/Bogota',
    )
    await createEscalationDedup(
      tx,
      tenantId,
      {
        leadId: detail.lead.id,
        propertyId: detail.property?.id ?? null,
        reason: 'complex_question',
        reasonDetail: `Cita del ${when}${detail.property ? ` en ${detail.property.title}` : ''} escalada por un asesor${reason ? `: ${reason}` : ''}`,
        priority: 'high',
        origin: 'manual',
      },
      deps.integrations.clock.now(),
    )
  })
}

/** Cita confirmada por un asesor (la confirmación del propietario avisa al cliente en el flujo). */
export async function noticeAppointmentConfirmed(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
  by: 'owner' | 'agent',
) {
  const { detail, info, advisor } = await appointmentNoticeContext(deps, tenantId, appointmentId)
  if (!detail || !info) return
  const when = formatWhen(detail.appt.scheduledAt, info.settings.timezone)
  const title = detail.property?.title ?? 'la propiedad'
  if (by === 'agent') {
    // La confirmación del asesor es el momento en que el cliente recibe la dirección
    // exacta (también si la ubicación es aproximada en el catálogo).
    const address = detail.property?.address?.trim()
    const where = address
      ? `
📍 Dirección: ${address}${detail.property?.zone ? `, ${detail.property.zone}` : ''}`
      : ''
    await tellClient(
      deps,
      tenantId,
      detail,
      info,
      advisor,
      `✅ Tu visita a *${title}* quedó confirmada para el ${when}. ¡Te esperamos!${where}`,
      { title, when, what: 'quedó confirmada' },
    )
  } else if (advisor) {
    await notify(deps, {
      tenantId,
      recipient: {
        phone: advisor.phone,
        name: advisor.name,
        email: advisor.email,
        type: advisor.type,
      },
      text: ownerConfirmedStaffText({
        lead: detail.lead,
        title,
        when,
        links: await staffLinks(deps, tenantId, detail, info.slug),
        template: info.settings.notifications.staff_texts.appointment_owner_confirmed,
      }),
      related: { type: 'appointment', id: appointmentId },
    })
  }
}
