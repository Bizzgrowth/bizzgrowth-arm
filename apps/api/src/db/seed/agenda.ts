import { agendaSpecialDates, visitSchedules } from '../schema'
import type { SeedCtx } from './context'

/*
 * Agenda configurable: un horario de visitas de ejemplo (sala de ventas, sin propiedades
 * asignadas para no cambiar la agenda de las demás pruebas) y los cierres de fin de año del AÑO
 * SIGUIENTE (fuera de cualquier horizonte de agenda: no tocan las pruebas que agendan hoy).
 */
export async function seedAgenda(ctx: SeedCtx, adminId: string) {
  const { tx, id, tenantId } = ctx
  await tx
    .insert(visitSchedules)
    .values({
      id: id('visit-schedule:sala'),
      tenantId,
      name: 'Sala de ventas (ejemplo)',
      slots: [4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '10:00', endTime: '16:00' })),
      createdBy: adminId,
    })
    .onConflictDoNothing()
  const year = new Date(ctx.base).getUTCFullYear() + 1
  for (const day of ['12-24', '12-31']) {
    await tx
      .insert(agendaSpecialDates)
      .values({
        id: id(`special-date:${day}`),
        tenantId,
        date: `${year}-${day}`,
        kind: 'closed',
        note: 'Cierre de fin de año',
        createdBy: adminId,
      })
      .onConflictDoNothing()
  }
}
