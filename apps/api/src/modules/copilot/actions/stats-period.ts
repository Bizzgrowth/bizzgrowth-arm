import { sql } from 'drizzle-orm'
import { notTeamLead, VERIFIED_LEAD_SQL } from '../../leads/review-sql'
import { rangeBounds } from '../dates'
import { bold } from '../format'
import { periodText, type ResolvedPeriod } from '../period'
import { inboundTotals } from './inbox-activity'
import type { ActionCtx, QueryResult } from './types'

/*
 * ESTADÍSTICAS DE UN PERIODO («¿cómo nos fue esta semana?», «¿cuántos llegaron hoy?»):
 * SOLO cifras de ese periodo, con los mismos criterios del Dashboard (clientes que cuentan =
 * `VERIFIED_LEAD_SQL`: verificados, sin spam y nunca una persona del equipo). Producción
 * «y hoy hoy cuántos llegaron?» se contestaba con «nuevos en los últimos 30 días: 17».
 * Lo que solo existe acumulado (conversión, visitas del portal, interés por apartamento) NO se
 * mezcla: se dice que por periodo no se tiene. Mensajes solo si el rol ve la Bandeja (paridad).
 */

interface Row extends Record<string, unknown> {
  leads_new: number
  appt_in_range: number
  appt_created: number
  appt_completed: number
  esc_new: number
  esc_still_open: number
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** «por día», «por semana», «por mes» (lo que no se tiene de ese periodo). */
function unitOf(r: ResolvedPeriod): string {
  if (r.from === r.to) return 'por día'
  if (r.named === 'this_month' || r.named === 'last_month' || r.named === 'last_30_days') {
    return 'por mes'
  }
  return r.named ? 'por semana' : 'por periodo'
}

export async function periodStats(
  ctx: ActionCtx,
  r: ResolvedPeriod,
  /** Conversión, visitas e interés ACUMULADOS (solo si los preguntaron): rotulados aparte. */
  accumulated: string[] = [],
): Promise<QueryResult> {
  const b = rangeBounds(r, ctx.timezone)
  const since = sql`${b.since.toISOString()}::timestamptz`
  const until = sql`${b.until.toISOString()}::timestamptz`
  const seesInbox = ctx.scope.can('conversations:read')
  const { row, inbound } = await ctx.scope.db.read(async (tx) => {
    const [row] = await tx.execute<Row>(sql`
      select
        (select count(*)::int from public.leads
          where ${VERIFIED_LEAD_SQL} and created_at >= ${since} and created_at < ${until}) as leads_new,
        (select count(*)::int from public.appointments a join public.leads leads on leads.id = a.lead_id
          where a.scheduled_at >= ${since} and a.scheduled_at < ${until} and a.status <> 'cancelled'
            and ${notTeamLead}) as appt_in_range,
        (select count(*)::int from public.appointments a join public.leads leads on leads.id = a.lead_id
          where a.created_at >= ${since} and a.created_at < ${until} and ${notTeamLead}) as appt_created,
        (select count(*)::int from public.appointments a join public.leads leads on leads.id = a.lead_id
          where a.scheduled_at >= ${since} and a.scheduled_at < ${until} and a.status = 'completed'
            and ${notTeamLead}) as appt_completed,
        (select count(*)::int from public.escalations e left join public.leads leads on leads.id = e.lead_id
          where e.created_at >= ${since} and e.created_at < ${until}
            and (leads.id is null or ${notTeamLead})) as esc_new,
        (select count(*)::int from public.escalations e left join public.leads leads on leads.id = e.lead_id
          where e.created_at >= ${since} and e.created_at < ${until} and e.status in ('open', 'in_progress')
            and (leads.id is null or ${notTeamLead})) as esc_still_open`)
    return { row, inbound: seesInbox ? await inboundTotals(tx, ctx.scope, b) : null }
  })
  const n = (k: keyof Row) => Number(row?.[k] ?? 0)
  const when = periodText(r, ctx.timezone)
  const lines = [
    `📊 ${bold(cap(when))}:`,
    `• Clientes nuevos: ${n('leads_new')}`,
    ...(inbound
      ? [
          inbound.messages
            ? `• Mensajes de clientes: ${plural(inbound.messages, 'mensaje', 'mensajes')} en ${plural(inbound.chats, 'conversación', 'conversaciones')} (${inbound.unanswered} sin respuesta)`
            : '• Mensajes de clientes: 0',
        ]
      : []),
    `• Citas para esos días: ${n('appt_in_range')} (realizadas ${n('appt_completed')}) · agendadas en el periodo: ${n('appt_created')}`,
    `• Escalaciones nuevas: ${n('esc_new')}${n('esc_new') ? ` (siguen abiertas ${n('esc_still_open')})` : ''}`,
  ]
  const unit = unitOf(r)
  const tail = accumulated.length
    ? [`Acumulado desde el inicio (no lo tengo ${unit}):`, ...accumulated].join('\n')
    : `La conversión, las visitas del portal y el interés por apartamento son acumulados: no los tengo ${unit} (pregúntame «¿cómo vamos?» para verlos).`
  const text = [lines.join('\n'), tail].join('\n\n')
  // Cifras agregadas (sin datos personales): la IA las puede releer en el historial.
  return { ok: true, text, log: text }
}
