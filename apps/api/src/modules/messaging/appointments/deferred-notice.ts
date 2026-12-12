import { eq } from 'drizzle-orm'
import { appointments } from '../../../db/schema'
import type { NotifierDeps } from '../notifier'
import { botCtx } from '../store'
import { type DeferredClientNoticeJob, notifyClientGuarded } from './client-notice'

/*
 * Trabajo `client-notice-deferred`: el aviso al cliente de un cambio en su cita que se
 * pidió fuera de la franja de la Ley 2300 (`client-notice.ts`) sale a la siguiente hora permitida.
 * Antes de enviarlo se relee la cita: si cambió (otro cambio ya generó su propio aviso) o se
 * borró, este ya no aplica y no sale. Si sigue igual, pasa OTRA VEZ por todo el anti-spam
 * (franja, «no contactar», topes): un cliente que pidió la baja mientras tanto no lo recibe.
 */

export type DeferredNoticeOutcome = 'sent' | 'stale' | 'not_sent'

function parseJob(data: Record<string, unknown>): DeferredClientNoticeJob['notice'] | null {
  const n = (data as Partial<DeferredClientNoticeJob>).notice
  if (!n || typeof n !== 'object') return null
  if (typeof n.tenantId !== 'string' || typeof n.appointmentId !== 'string') return null
  if (typeof n.text !== 'string' || !n.lead || typeof n.lead.id !== 'string') return null
  if (!n.appointment || typeof n.appointment.scheduledAt !== 'string') return null
  return n
}

export async function sendDeferredClientNotice(
  deps: NotifierDeps,
  data: Record<string, unknown>,
): Promise<DeferredNoticeOutcome> {
  const n = parseJob(data)
  if (!n?.appointment) return 'stale'
  const expected = n.appointment
  const [row] = await deps.data.withTenant(botCtx(n.tenantId), (tx) =>
    tx
      .select({ status: appointments.status, scheduledAt: appointments.scheduledAt })
      .from(appointments)
      .where(eq(appointments.id, n.appointmentId)),
  )
  if (
    !row ||
    row.status !== expected.status ||
    row.scheduledAt.getTime() !== Date.parse(expected.scheduledAt)
  ) {
    deps.logger.info(
      { tenantId: n.tenantId, appointmentId: n.appointmentId },
      'aviso diferido descartado: la cita cambió antes de enviarlo',
    )
    return 'stale'
  }
  return (await notifyClientGuarded(deps, n)) ? 'sent' : 'not_sent'
}
