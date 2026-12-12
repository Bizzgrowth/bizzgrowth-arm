import { formatWhen } from '../../../integrations/whatsapp'
import { alreadyNotified, type NotifierDeps, notify } from '../notifier'
import { appointmentNoticeContext } from './notices'
import { staffLinks, unconfirmedStaffText } from './staff-text'

/*
 * el cliente no respondió a la confirmación SÍ/NO de la visita. El equipo recibe UN aviso
 * por los destinos del tema «citas» (grupo, celulares, correos) o, sin destinos, el asesor de la
 * cita: con su celular (o, si WhatsApp lo ocultó, el enlace al chat) para llamarlo o escribirle.
 * Texto editable en Configuración › Notificaciones (`appointment_unconfirmed`). Una sola vez por
 * cita (`alreadyNotified`); si la cita ya no está activa o el cliente ya respondió, no se avisa.
 */

export const UNCONFIRMED_LOG = 'aviso_sin_confirmar'

export async function noticeUnconfirmed(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
  now: Date,
): Promise<boolean> {
  const { detail, info, advisor } = await appointmentNoticeContext(deps, tenantId, appointmentId)
  if (!detail || !info || !advisor) return false
  if (detail.appt.clientConfirmation !== 'pending') return false
  if (!['scheduled', 'confirmed'].includes(detail.appt.status)) return false
  if (detail.appt.scheduledAt <= now) return false
  if (await alreadyNotified(deps, tenantId, appointmentId, UNCONFIRMED_LOG, advisor.phone)) {
    return false
  }
  const when = formatWhen(detail.appt.scheduledAt, info.settings.timezone)
  const title = detail.property?.title ?? 'la propiedad'
  const r = await notify(deps, {
    tenantId,
    recipient: {
      phone: advisor.phone,
      name: advisor.name,
      email: advisor.email,
      type: advisor.type,
    },
    text: unconfirmedStaffText({
      lead: detail.lead,
      title,
      when,
      links: await staffLinks(deps, tenantId, detail, info.slug),
      template: info.settings.notifications.staff_texts.appointment_unconfirmed,
    }),
    logName: UNCONFIRMED_LOG,
    related: { type: 'appointment', id: appointmentId },
    emailSubject: `El cliente no ha confirmado su visita: ${title} — ${when}`,
  })
  return r.whatsapp || r.email
}
