import { eq } from 'drizzle-orm'
import { appointments, visitSurveys } from '../schema'
import { at, type SeedCtx } from './context'

/**
 * una encuesta de satisfacción ya respondida para la cita «realizada» de ejemplo de cada
 * tenant (las pruebas de RLS exigen filas de ambos en cada tabla de tenant). Idempotente.
 */
export async function seedVisitSurveys(ctx: SeedCtx) {
  const { tx, id, tenantId, base } = ctx
  const [visit] = await tx
    .select({
      id: appointments.id,
      leadId: appointments.leadId,
      propertyId: appointments.propertyId,
      assignedTo: appointments.assignedTo,
    })
    .from(appointments)
    .where(eq(appointments.id, id('appointment:completed')))
  if (!visit?.leadId) return
  await tx
    .insert(visitSurveys)
    .values({
      id: id('visit-survey:completed'),
      tenantId,
      appointmentId: visit.id,
      leadId: visit.leadId,
      propertyId: visit.propertyId,
      assignedTo: visit.assignedTo,
      status: 'answered',
      sentAt: at(base, -1, 14),
      rating: 5,
      comment: 'Muy buena atención (ejemplo)',
      answeredAt: at(base, -1, 15),
    })
    .onConflictDoNothing()
}
