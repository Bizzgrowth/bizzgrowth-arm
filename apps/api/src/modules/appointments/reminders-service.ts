import type { AppointmentReminders } from '@inmobiliaria/contracts'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { loadAppointmentReminders } from '../messaging/appointments/reminder-view'
import * as repo from './repo'

/**
 * plan de recordatorios de una cita para el panel (`GET /v1/appointments/:id/reminders`):
 * el mismo cálculo que usa el job y que recibe el Empleado IA al agendar. Misma visibilidad que el
 * detalle (RLS del tenant): una cita ajena o inexistente da el mismo 404.
 */
export async function appointmentReminders(
  scope: Scope,
  id: string,
  now = new Date(),
): Promise<AppointmentReminders> {
  return scope.db.read(async (tx) => {
    const row = await repo.findById(tx, id)
    if (!row) throw errors.notFound('Cita')
    return (await loadAppointmentReminders(tx, scope.auth.tenant.id, row, now)).plan
  })
}
