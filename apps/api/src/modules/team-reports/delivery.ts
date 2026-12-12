import type { AiAlertDeliveryStatus } from '@inmobiliaria/contracts'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { aiAlertTargets, teamReportSends } from '../../db/schema'
import { escapeHtml } from '../../integrations/email/templates'
import { type AlertDeps, alertChannel, sendToTarget, type TargetRow } from '../ai-alerts/deliver'

/*
 * Envío de los avisos al equipo a los destinos ELEGIDOS en la configuración (grupo de
 * WhatsApp, celulares o correos de Configuración › Notificaciones), por la misma vía de los demás
 * avisos internos (`sendToTarget`: Evolution para WhatsApp, SMTP para correo). Es comunicación
 * interna: no aplica la franja de contacto de la Ley 2300. Y el registro de lo enviado
 * (`team_report_sends`) con reclamo ATÓMICO: dos réplicas o un reintento nunca envían dos veces.
 */

export type Counts = Record<AiAlertDeliveryStatus, number>

const emptyCounts = (): Counts => ({
  sent: 0,
  failed: 0,
  not_configured: 0,
  no_channel: 0,
  disabled: 0,
})

/** Destinos ACTIVOS de la inmobiliaria con esos ids (en el orden en que se registraron). */
export async function selectedTargets(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  ids: string[],
): Promise<TargetRow[]> {
  if (!ids.length) return []
  return deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(aiAlertTargets)
        .where(
          and(
            eq(aiAlertTargets.tenantId, tenantId),
            eq(aiAlertTargets.enabled, true),
            inArray(aiAlertTargets.id, ids),
          ),
        )
        .orderBy(asc(aiAlertTargets.createdAt)),
    { readOnly: true },
  )
}

/** Envía el texto a cada destino. Nunca lanza. */
export async function deliverToTargets(
  deps: AlertDeps,
  tenantId: string,
  targets: TargetRow[],
  msg: { text: string; subject: string },
): Promise<Counts> {
  const counts = emptyCounts()
  if (!targets.length) return counts
  const needsWhatsapp = targets.some((t) => t.kind !== 'email')
  const channel = needsWhatsapp ? await alertChannel(deps, tenantId).catch(() => null) : null
  const html = `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">${escapeHtml(
    msg.text,
  )
    .replaceAll('*', '')
    .replaceAll('\n', '<br>')}</div>`
  for (const t of targets) {
    counts[await sendToTarget(deps, t, { subject: msg.subject, text: msg.text, html }, channel)]++
  }
  return counts
}

/** Reclama el resumen del día local `dateKey` (true = este proceso lo envía; false = ya salió). */
export async function claimDaily(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  dateKey: string,
): Promise<boolean> {
  const rows = await deps.data.withSystem((tx) =>
    tx
      .insert(teamReportSends)
      .values({ tenantId, kind: 'daily', subjectKey: dateKey })
      .onConflictDoNothing()
      .returning({ id: teamReportSends.id }),
  )
  return rows.length > 0
}

/**
 * Reclama la alerta de cliente caliente de un lead: nueva, o la anterior tiene más de
 * `HOT_LEAD_REPEAT_HOURS` (la misma alerta del mismo lead no se repite en 24 h).
 */
export const HOT_LEAD_REPEAT_HOURS = 24

export async function claimHotLead(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  leadId: string,
  now: Date,
  details: Record<string, unknown>,
): Promise<boolean> {
  const since = new Date(now.getTime() - HOT_LEAD_REPEAT_HOURS * 3_600_000)
  const rows = await deps.data.withSystem((tx) =>
    tx
      .insert(teamReportSends)
      .values({ tenantId, kind: 'hot_lead', subjectKey: leadId, sentAt: now, details })
      .onConflictDoUpdate({
        target: [teamReportSends.tenantId, teamReportSends.kind, teamReportSends.subjectKey],
        set: { sentAt: now, details },
        setWhere: sql`${teamReportSends.sentAt} <= ${since.toISOString()}::timestamptz`,
      })
      .returning({ id: teamReportSends.id }),
  )
  return rows.length > 0
}

/** Anota el resultado del envío en el registro (sin el texto ni los destinos completos). */
export async function recordResult(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  tenantId: string,
  kind: 'daily' | 'hot_lead',
  subjectKey: string,
  details: Record<string, unknown>,
) {
  await deps.data
    .withSystem((tx) =>
      tx
        .update(teamReportSends)
        .set({ details })
        .where(
          and(
            eq(teamReportSends.tenantId, tenantId),
            eq(teamReportSends.kind, kind),
            eq(teamReportSends.subjectKey, subjectKey),
          ),
        ),
    )
    .catch((err: unknown) => deps.logger.warn({ err }, 'no se pudo anotar el aviso al equipo'))
}
