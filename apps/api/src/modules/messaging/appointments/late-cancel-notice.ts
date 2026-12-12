import { readPublishedAssistantConfig } from '../../assistant/runtime'
import { createEscalationDedup } from '../escalations'
import { type NotifierDeps, notify } from '../notifier'
import { botCtx, staffRecipient, tenantInfo } from '../store'
import { lateCancelStaffText } from './staff-text'
import type { AppointmentDetail } from './store'

type Advisor = Awaited<ReturnType<typeof staffRecipient>>

/** Aviso INTERNO de cancelación tardía (nunca al cliente por este motivo). */
export async function noticeLateCancellation(
  deps: NotifierDeps,
  tenantId: string,
  detail: AppointmentDetail,
  c: { when: string; title: string; by: 'client' | 'owner'; reason: string; advisor: Advisor },
) {
  const { node, admin, template } = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const config = (await readPublishedAssistantConfig(tx, tenantId)).config
    const info = await tenantInfo(tx, tenantId)
    return {
      node: config.nodes.reminders,
      admin: await staffRecipient(tx, tenantId, null, info?.settings),
      template: info?.settings.notifications.staff_texts.appointment_late_cancel,
    }
  })
  const base = { lead: detail.lead, by: c.by, title: c.title, when: c.when, reason: c.reason }
  // al equipo le llega el texto de la inmobiliaria; la escalación para el Empleado IA
  // (más abajo) usa SIEMPRE el de siempre, que es el que entiende bien el contexto.
  const text = lateCancelStaffText({ ...base, template })
  const standard = lateCancelStaffText(base)
  const targets: Advisor[] = [c.advisor]
  if (node.late_cancel_notify === 'advisor_and_admin' && admin?.phone !== c.advisor?.phone) {
    targets.push(admin)
  }
  for (const r of targets) {
    if (!r) continue
    await notify(deps, {
      tenantId,
      recipient: { phone: r.phone, name: r.name, email: r.email, type: r.type },
      text,
      related: { type: 'appointment', id: detail.appt.id },
      emailSubject: `Cancelación tardía: ${c.title} — ${c.when}`,
    })
  }
  if (c.by === 'owner') {
    await deps.data.withTenant(botCtx(tenantId), (tx) =>
      createEscalationDedup(
        tx,
        tenantId,
        {
          leadId: detail.lead.id,
          propertyId: detail.property?.id ?? null,
          reason: 'complex_question',
          reasonDetail: `${standard} Ofrece al cliente reagendar y discúlpate por el cambio.`,
          priority: 'high',
          origin: 'automatic',
        },
        deps.integrations.clock.now(),
      ),
    )
  }
}
