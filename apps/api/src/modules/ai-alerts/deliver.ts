import {
  AI_ALERT_DEFAULT_WINDOW_MINUTES,
  type AiAlertDeliveryStatus,
  type AiAlertTargetKind,
  type AiAlertTopic,
} from '@inmobiliaria/contracts'
import { and, arrayContains, asc, eq, isNull, or } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { aiAlertTargets, platformAiAlerts } from '../../db/schema'
import { logStep } from '../messaging/store'
import { type ResolvedChannel, resolveChannel } from '../whatsapp/channels/resolve'
import type { AlertMessage } from './messages'

/*
 * Envío de los avisos de la IA a los destinos ACTIVOS de la plataforma y de la
 * inmobiliaria (leídos en cada aviso, sin caché: un cambio en el panel aplica en el siguiente).
 * Correo con el mailer (sin SMTP → `not_configured`, sin fallar); WhatsApp (celulares y grupo)
 * por el número conectado de la inmobiliaria vía Evolution (sin vía → `no_channel`). Es
 * comunicación interna: no aplica el horario de contacto de la Ley 2300. Cada envío queda en el
 * monitor (paso `ai_alert`) sin el texto ni los destinos completos.
 */

export type AlertDeps = Pick<
  AppDeps,
  'data' | 'email' | 'integrations' | 'logger' | 'cipher' | 'env'
>
export type TargetRow = typeof aiAlertTargets.$inferSelect

export async function alertWindowMinutes(deps: Pick<AppDeps, 'data'>): Promise<number> {
  const [row] = await deps.data.withSystem(
    (tx) => tx.select().from(platformAiAlerts).where(eq(platformAiAlerts.id, 1)),
    { readOnly: true },
  )
  return row?.windowMinutes ?? AI_ALERT_DEFAULT_WINDOW_MINUTES
}

/**
 * Destinos activos de un tema para una inmobiliaria, sin repetidos. Fallas de la IA: los de
 * la plataforma + los suyos; citas y atención: solo los suyos.
 */
export async function activeTargets(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  topic: AiAlertTopic = 'ai_failures',
): Promise<TargetRow[]> {
  const owner =
    topic === 'ai_failures'
      ? or(isNull(aiAlertTargets.tenantId), eq(aiAlertTargets.tenantId, tenantId))
      : eq(aiAlertTargets.tenantId, tenantId)
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(aiAlertTargets)
        .where(
          and(
            eq(aiAlertTargets.enabled, true),
            owner,
            arrayContains(aiAlertTargets.topics, [topic]),
          ),
        )
        .orderBy(asc(aiAlertTargets.createdAt)),
    { readOnly: true },
  )
  const seen = new Set<string>()
  return rows.filter((r) => {
    const key = `${r.kind}:${r.value}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * destinos activos de la PLATAFORMA (`tenant_id` NULL) de un tema, sin repetidos. Es la misma
 * tabla y el mismo envío (`sendToTarget`) de las fallas de la IA; solo cambia quién los recibe.
 */
export async function platformTargets(
  deps: Pick<AppDeps, 'data'>,
  topic: AiAlertTopic,
): Promise<TargetRow[]> {
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(aiAlertTargets)
        .where(
          and(
            eq(aiAlertTargets.enabled, true),
            isNull(aiAlertTargets.tenantId),
            arrayContains(aiAlertTargets.topics, [topic]),
          ),
        )
        .orderBy(asc(aiAlertTargets.createdAt)),
    { readOnly: true },
  )
  const seen = new Set<string>()
  return rows.filter((r) => {
    const key = `${r.kind}:${r.value}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Vía de WhatsApp de la inmobiliaria que puede escribir a celulares y grupos (Evolution). */
export function alertChannel(deps: AlertDeps, tenantId: string | null) {
  if (!tenantId) return Promise.resolve(null)
  return resolveChannel(deps, tenantId, { channelType: 'whatsapp', requireGroups: true })
}

/** Envía UN aviso a UN destino. Nunca lanza. */
export async function sendToTarget(
  deps: AlertDeps,
  target: { kind: string; value: string },
  msg: AlertMessage,
  channel: ResolvedChannel | null,
): Promise<AiAlertDeliveryStatus> {
  const kind = target.kind as AiAlertTargetKind
  try {
    if (kind === 'email') {
      if (!deps.email.configured) return 'not_configured'
      const r = await deps.email.send({
        to: target.value,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
      })
      return r.sent ? 'sent' : 'failed'
    }
    if (!channel) return 'no_channel'
    if (kind === 'group') await channel.provider.sendToGroup(target.value, msg.text)
    else await channel.provider.sendText(target.value, msg.text)
    return 'sent'
  } catch (err) {
    deps.logger.warn(
      { kind, err: err instanceof Error ? err.message : String(err) },
      'no se pudo enviar el aviso de la IA',
    )
    return 'failed'
  }
}

/** Envía el aviso a todos los destinos activos (plataforma + inmobiliaria) y lo deja en el monitor. */
export async function deliverAlert(
  deps: AlertDeps,
  tenantId: string,
  msg: AlertMessage,
  /**
   * también la vigilancia de recepción de WhatsApp (`reception_lost` / `reception_recovered`);
   * caída y reconexión de un canal (`channel_down` / `channel_up`).
   */
  event:
    | 'failure'
    | 'recovery'
    | 'reception_lost'
    | 'reception_recovered'
    | 'voice_failure'
    | 'channel_down'
    | 'channel_up',
): Promise<Record<AiAlertDeliveryStatus, number>> {
  const counts: Record<AiAlertDeliveryStatus, number> = {
    sent: 0,
    failed: 0,
    not_configured: 0,
    no_channel: 0,
    disabled: 0,
  }
  const targets = await activeTargets(deps, tenantId).catch(() => [])
  const needsWhatsapp = targets.some((t) => t.kind !== 'email')
  const channel = needsWhatsapp ? await alertChannel(deps, tenantId).catch(() => null) : null
  for (const t of targets) counts[await sendToTarget(deps, t, msg, channel)]++
  await logStep(deps, {
    tenantId,
    step: 'ai_alert',
    status: counts.sent > 0 ? 'ok' : targets.length === 0 ? 'skipped' : 'error',
    details: { event, targets: targets.length, ...counts },
  })
  return counts
}
