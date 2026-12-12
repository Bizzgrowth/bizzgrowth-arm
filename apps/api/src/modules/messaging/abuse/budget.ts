import { sql } from 'drizzle-orm'
import type { PipelineDeps } from '../pipeline/shared'
import type { AbuseDetection } from './detectors'
import { type AbuseSettings, DEFAULT_ABUSE_SETTINGS } from './limits'

/*
 * Topes de turnos de IA (costo real del proveedor). Cuenta los turnos de los canales en
 * `ai_usage_turns` (una fila por turno, índice `tenant_id, occurred_at`). La lee el sistema
 * (`withSystem`, la tabla solo la ven los admins) acotada SIEMPRE al tenant del mensaje. El chat
 * de prueba y las evaluaciones no cuentan. Ventanas móviles de 1 h y 24 h. Los topes salen del
 * nodo Reglas y límites (editables en el panel).
 */

const LIVE_SOURCES = sql`('whatsapp', 'instagram', 'messenger')`

export interface BudgetQuery {
  tenantId: string
  conversationId: string
  now: Date
  /** Tras una reanudación, los topes por conversación cuentan desde aquí. */
  since: Date | null
}

export async function budgetDetection(
  deps: Pick<PipelineDeps, 'data'>,
  q: BudgetQuery,
  cfg: AbuseSettings = DEFAULT_ABUSE_SETTINGS,
): Promise<AbuseDetection | null> {
  const L = cfg.budget
  const day = new Date(q.now.getTime() - 24 * 3_600_000)
  const hour = new Date(q.now.getTime() - 3_600_000)
  const convFrom = q.since && q.since > day ? q.since : day
  const convHourFrom = convFrom > hour ? convFrom : hour
  const [row] = await deps.data.withSystem((tx) =>
    tx.execute<{ conv_hour: number; conv_day: number; tenant_day: number }>(sql`
      select
        count(*) filter (where conversation_id = ${q.conversationId}::uuid
          and occurred_at >= ${convHourFrom.toISOString()}::timestamptz)::int as conv_hour,
        count(*) filter (where conversation_id = ${q.conversationId}::uuid
          and occurred_at >= ${convFrom.toISOString()}::timestamptz)::int as conv_day,
        count(*)::int as tenant_day
      from public.ai_usage_turns
      where tenant_id = ${q.tenantId}::uuid
        and occurred_at >= ${day.toISOString()}::timestamptz
        and source in ${LIVE_SOURCES}`),
  )
  if (!row) return null
  const hit = (kind: string, detail: string, count: number, limit: number): AbuseDetection => ({
    reason: 'budget',
    kind,
    detail,
    evidence: { count, limit },
  })
  if (row.tenant_day >= L.tenantDay) {
    return hit(
      'tenant_day',
      `la inmobiliaria ya usó ${row.tenant_day} respuestas de IA en 24 h (tope ${L.tenantDay})`,
      row.tenant_day,
      L.tenantDay,
    )
  }
  if (row.conv_day >= L.conversationDay) {
    return hit(
      'conversation_day',
      `${row.conv_day} respuestas de IA en esta conversación en 24 h (tope ${L.conversationDay})`,
      row.conv_day,
      L.conversationDay,
    )
  }
  if (row.conv_hour >= L.conversationHour) {
    return hit(
      'conversation_hour',
      `${row.conv_hour} respuestas de IA en esta conversación en 1 h (tope ${L.conversationHour})`,
      row.conv_hour,
      L.conversationHour,
    )
  }
  return null
}
