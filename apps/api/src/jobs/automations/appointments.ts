import { and, eq, lt } from 'drizzle-orm'
import { appointments } from '../../db/schema'
import { emitDomainEvent } from '../../lib/domain-events'
import { appendNote, transitionAppointment } from '../../modules/messaging/appointments'
import { enabledTenants } from '../../modules/messaging/automations'
import { createEscalationDedup } from '../../modules/messaging/escalations'
import { botCtx } from '../../modules/messaging/store'
import { HOUR, type JobDeps } from './shared'

// Los recordatorios están en `reminders.ts` y la pregunta de no-show en `visit-outcome.ts`.

// ---------------------------------------------------------------------------
// Aprobaciones del propietario vencidas → cita cancelada + aviso + escalación
// ---------------------------------------------------------------------------

export async function expirePendingApprovals(deps: JobDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  const tenants = await deps.data.withSystem((tx) => enabledTenants(tx, 'expire_approvals'))
  let count = 0
  for (const { tenantId, config } of tenants) {
    const cutoff = new Date(now.getTime() - config.hours * HOUR)
    count += await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      const expired = await tx
        .select({
          id: appointments.id,
          leadId: appointments.leadId,
          propertyId: appointments.propertyId,
        })
        .from(appointments)
        .where(
          and(
            eq(appointments.tenantId, tenantId),
            eq(appointments.status, 'pending_approval'),
            lt(appointments.createdAt, cutoff),
          ),
        )
        .limit(10) // freno de seguridad por corrida (v1: MAX_ESCALATIONS_PER_RUN)
      let n = 0
      for (const a of expired) {
        const reason = `El propietario no respondió en ${config.hours} h`
        const row = await transitionAppointment(tx, a.id, ['pending_approval'], 'cancelled', {
          cancelledBy: 'system',
          cancelledAt: now,
          approvalToken: null,
        })
        if (!row) continue
        await appendNote(tx, a.id, `Cancelada automáticamente: ${reason}`)
        await emitDomainEvent(tx, tenantId, 'appointment.cancelled', {
          appointmentId: a.id,
          by: 'system',
          reason,
        })
        await createEscalationDedup(
          tx,
          tenantId,
          {
            leadId: a.leadId,
            propertyId: a.propertyId,
            reason: 'timeout',
            reasonDetail: `Cita pendiente de aprobación sin respuesta por más de ${config.hours} h (cita ${a.id})`,
            priority: 'high',
            origin: 'automatic',
          },
          now,
        )
        n++
      }
      return n
    })
  }
  return count
}
