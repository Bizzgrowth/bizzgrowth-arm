import { and, eq, gt, inArray, isNotNull } from 'drizzle-orm'
import { appointments } from '../../db/schema'
import { readPublishedAssistantConfig } from '../../modules/assistant/runtime'
import { noticeUnconfirmed } from '../../modules/messaging/appointments/unconfirmed-notice'
import { botCtx } from '../../modules/messaging/store'
import type { JobDeps } from './shared'

/*
 * seguimiento de la confirmación de asistencia. Si el cliente no respondió al SÍ/NO
 * `unconfirmed_alert_minutes` después de pedírselo (nodo «Recordatorios y confirmación»,
 * encendido por defecto, 30 min), el equipo recibe UN aviso (`unconfirmed-notice.ts`). Solo citas
 * activas y futuras con la confirmación todavía `pending`; la respuesta del cliente, la
 * cancelación o la visita ya realizada lo evitan, y `alreadyNotified` impide repetirlo.
 */

export async function alertUnconfirmed(deps: JobDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  const pending = await deps.data.withSystem((tx) =>
    tx
      .select({
        id: appointments.id,
        tenantId: appointments.tenantId,
        requestedAt: appointments.confirmationRequestedAt,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.clientConfirmation, 'pending'),
          inArray(appointments.status, ['scheduled', 'confirmed']),
          gt(appointments.scheduledAt, now),
          isNotNull(appointments.confirmationRequestedAt),
        ),
      ),
  )
  const nodes = new Map<string, { enabled: boolean; minutes: number }>()
  let sent = 0
  for (const a of pending) {
    let node = nodes.get(a.tenantId)
    if (!node) {
      const cfg = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
        readPublishedAssistantConfig(tx, a.tenantId),
      )
      const r = cfg.config.nodes.reminders
      node = { enabled: r.enabled && r.unconfirmed_alert, minutes: r.unconfirmed_alert_minutes }
      nodes.set(a.tenantId, node)
    }
    if (!node.enabled || !a.requestedAt) continue
    if (a.requestedAt.getTime() + node.minutes * 60_000 > now.getTime()) continue
    if (await noticeUnconfirmed(deps, a.tenantId, a.id, now)) sent++
  }
  return sent
}
