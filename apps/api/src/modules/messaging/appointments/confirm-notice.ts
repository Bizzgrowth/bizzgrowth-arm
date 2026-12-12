import { formatWhen } from '../../../integrations/whatsapp'
import { alreadyNotified, type NotifierDeps, notify } from '../notifier'
import { appointmentNoticeContext } from './notices'
import { attendanceConfirmedStaffText, staffLinks } from './staff-text'

/*
 * el cliente respondió «sí, asisto» al recordatorio (botón, mensaje corto o conversación con
 * el Empleado IA). Antes solo se anotaba en la cita; ahora el equipo recibe el aviso por los
 * destinos del tema «citas» (grupo, celulares, correos) o, sin destinos, el asesor de la cita.
 * Texto editable en Configuración › Notificaciones (`appointment_attendance_confirmed`). Sin
 * duplicados: si el evento se reintenta, `alreadyNotified` lo detiene; si la cita cambió o el
 * cliente se arrepintió mientras tanto, no se avisa.
 */

export const CONFIRMED_LOG = 'aviso_asistencia_si'

export async function noticeClientConfirmed(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
) {
  const { detail, info, advisor } = await appointmentNoticeContext(deps, tenantId, appointmentId)
  if (!detail || !info || !advisor) return
  if (detail.appt.clientConfirmation !== 'confirmed') return
  if (!['scheduled', 'confirmed', 'pending_approval'].includes(detail.appt.status)) return
  if (await alreadyNotified(deps, tenantId, appointmentId, CONFIRMED_LOG, advisor.phone)) return
  const when = formatWhen(detail.appt.scheduledAt, info.settings.timezone)
  const title = detail.property?.title ?? 'la propiedad'
  await notify(deps, {
    tenantId,
    recipient: {
      phone: advisor.phone,
      name: advisor.name,
      email: advisor.email,
      type: advisor.type,
    },
    text: attendanceConfirmedStaffText({
      lead: detail.lead,
      title,
      when,
      links: await staffLinks(deps, tenantId, detail, info.slug),
      template: info.settings.notifications.staff_texts.appointment_attendance_confirmed,
    }),
    logName: CONFIRMED_LOG,
    related: { type: 'appointment', id: appointmentId },
    emailSubject: `El cliente confirmó su asistencia: ${title} — ${when}`,
  })
}
