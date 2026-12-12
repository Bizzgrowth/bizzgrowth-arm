import { AI_ALERT_TARGET_KIND_LABELS, type AiAlertTargetKind } from '@inmobiliaria/contracts'
import { notificationLogs } from '../../db/schema'
import { deliverTeamNotice, teamTopicOf } from '../ai-alerts/team'
import type { NotifierDeps, NotifyInput, NotifyResult } from './notifier'

/*
 * Aviso INTERNO (asesor/administrador) por los destinos del equipo de la inmobiliaria
 * (grupo de WhatsApp, celulares, correos; Configuración › Notificaciones). Si hay destinos para el
 * tema, el aviso va solo a ellos y cada envío queda en `notification_logs`; si no hay, o ninguno
 * se pudo entregar, devuelve null y `notify` sigue con el asesor o el administrador de siempre.
 */

const FALLBACK_SUBJECT = 'Aviso del Empleado IA'

export async function notifyTeam(
  deps: NotifierDeps,
  input: NotifyInput,
  body: string,
): Promise<NotifyResult | null> {
  if (input.recipient.type === 'client' || input.personal || !body.trim()) return null
  const r = await deliverTeamNotice(deps, input.tenantId, teamTopicOf(input.related), {
    text: body,
    subject: input.emailSubject ?? FALLBACK_SUBJECT,
  })
  if (r.targets === 0) return null
  if (r.duplicate) return { whatsapp: true, email: false, messageId: null }
  const result: NotifyResult = { whatsapp: false, email: false, messageId: null }
  for (const d of r.deliveries) {
    const isEmail = d.target.kind === 'email'
    if (d.status === 'sent') {
      if (isEmail) result.email = true
      else result.whatsapp = true
    }
    try {
      await deps.data.withSystem((tx) =>
        tx.insert(notificationLogs).values({
          tenantId: input.tenantId,
          channel: isEmail ? 'email' : 'evolution_whatsapp',
          // Plantilla y celular del destinatario ORIGINAL: `alreadyNotified` (no repetir el aviso
          // si el evento se reintenta) los busca así; el destino real va en el nombre.
          templateName: input.template?.name ?? input.logName ?? null,
          recipientPhone: input.recipient.phone,
          recipientName: `${
            d.target.label ?? AI_ALERT_TARGET_KIND_LABELS[d.target.kind as AiAlertTargetKind]
          } (destino del equipo)`.slice(0, 200),
          recipientType: input.recipient.type,
          relatedType: input.related?.type ?? null,
          relatedId: input.related?.id ?? null,
          status: d.status === 'sent' ? 'sent' : 'failed',
          errorMessage: d.status === 'sent' ? null : `destino del equipo: ${d.status}`,
        }),
      )
    } catch (err) {
      deps.logger.warn({ err }, 'no se pudo registrar el aviso al equipo')
    }
  }
  return result.whatsapp || result.email ? result : null
}
