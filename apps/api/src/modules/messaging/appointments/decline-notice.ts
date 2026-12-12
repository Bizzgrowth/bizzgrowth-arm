import { formatWhen } from '../../../integrations/whatsapp'
import { alreadyNotified, type NotifierDeps, notify } from '../notifier'
import { leadContactLabel } from '../store'
import { appointmentNoticeContext } from './notices'
import { attendanceDeclinedStaffText, staffLinks } from './staff-text'

/*
 * el cliente respondió NO al recordatorio y la inmobiliaria NO cancela sola
 * (`decline_cancels` apagado en «Recordatorios y confirmación», ASISTENTE-CONFIGURABLE.md §24):
 * la visita sigue agendada y el asesor (o el contacto para visitas) recibe el aviso para llamarlo,
 * reagendarla o cancelarla. Al cliente no se le escribe aquí: le responde el Empleado IA en el
 * chat. Si mientras tanto la cita cambió (reprogramada, cancelada, volvió a decir que sí), no se
 * avisa.
 * el texto es editable en Configuración › Notificaciones (`appointment_attendance_declined`),
 * con el formato de los avisos de cita (cliente, propiedad, fecha, enlaces a la ficha y al chat),
 * llega por los destinos del tema «citas» y no se repite si el evento se reintenta.
 */

export const DECLINED_LOG = 'aviso_asistencia_no'
/** el cliente eligió «Reprogramar» en la confirmación. */
export const RESCHEDULE_LOG = 'aviso_pidio_reprogramar'

export async function noticeClientDeclined(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
  note: string | null,
  reschedule = false,
) {
  const { detail, info, advisor } = await appointmentNoticeContext(deps, tenantId, appointmentId)
  if (!detail || !info || !advisor) return
  const state = reschedule ? 'reschedule_requested' : 'declined'
  if (detail.appt.clientConfirmation !== state) return
  if (!['scheduled', 'confirmed'].includes(detail.appt.status)) return
  const log = reschedule ? RESCHEDULE_LOG : DECLINED_LOG
  if (await alreadyNotified(deps, tenantId, appointmentId, log, advisor.phone)) return
  const when = formatWhen(detail.appt.scheduledAt, info.settings.timezone)
  const title = detail.property?.title ?? 'la propiedad'
  const links = await staffLinks(deps, tenantId, detail, info.slug)
  if (reschedule) {
    // Texto fijo: el aviso editable de Configuración › Notificaciones es el del NO.
    const who = `${detail.lead.name ?? 'El cliente'} (${leadContactLabel(detail.lead)})`
    await notify(deps, {
      tenantId,
      recipient: {
        phone: advisor.phone,
        name: advisor.name,
        email: advisor.email,
        type: advisor.type,
      },
      text: `🔁 ${who} pidió REPROGRAMAR su visita a *${title}* del ${when}. El Empleado IA le está ofreciendo otros horarios; la visita sigue agendada hasta que la mueva.${links.chatUrl ? ` Chat: ${links.chatUrl}` : ''}`,
      logName: RESCHEDULE_LOG,
      related: { type: 'appointment', id: appointmentId },
      emailSubject: `El cliente pidió reprogramar: ${title} — ${when}`,
    })
    return
  }
  await notify(deps, {
    tenantId,
    recipient: {
      phone: advisor.phone,
      name: advisor.name,
      email: advisor.email,
      type: advisor.type,
    },
    text: attendanceDeclinedStaffText({
      lead: detail.lead,
      title,
      when,
      note,
      links,
      template: info.settings.notifications.staff_texts.appointment_attendance_declined,
    }),
    logName: DECLINED_LOG,
    related: { type: 'appointment', id: appointmentId },
    emailSubject: `El cliente no podrá asistir: ${title} — ${when}`,
  })
}
