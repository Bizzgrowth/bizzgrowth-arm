import type {
  AdvisorReportRow,
  DashboardReportMetrics,
  DashboardReportPeriod,
  DashboardReports,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import type { Scope } from '../../lib/scope'
import { tenantTimezone } from '../appointments/repo'
import { safeTimezone } from '../appointments/rules'
import { surveyReports } from './survey-reports'

/*
 * `GET /v1/dashboard/reports`: cifras por asesor y por período, en UNA transacción de solo
 * lectura con RLS. Definiciones en `packages/contracts/src/dashboard-reports.ts`. Quién ve qué:
 * administrador = equipo y cada asesor; asesor = solo sus filas (+ totales del equipo); solo
 * lectura = solo los totales (nunca se calcula para otro lo que el rol no puede ver: se filtra
 * antes de responder).
 */

/** Una respuesta que tardó más que esto ya no es una «respuesta»: es un chat retomado. */
const MAX_RESPONSE_DAYS = 7
/** Hacia atrás desde el inicio del período para encontrar el mensaje del cliente que originó la respuesta. */
const LOOKBACK_DAYS = MAX_RESPONSE_DAYS

interface Bounds {
  from: Date
  to: Date
}

/** Inicio (incluido) y fin (excluido) del período en la zona del tenant. */
async function periodBounds(tx: Tx, tz: string, period: DashboardReportPeriod): Promise<Bounds> {
  const zone = sql`${tz}::text`
  const today = sql`date_trunc('day', now() at time zone ${zone})`
  const month = sql`date_trunc('month', now() at time zone ${zone})`
  const exprs: Record<
    DashboardReportPeriod,
    { from: ReturnType<typeof sql>; to: ReturnType<typeof sql> }
  > = {
    last_7d: { from: sql`${today} - interval '6 days'`, to: sql`now() at time zone ${zone}` },
    last_30d: { from: sql`${today} - interval '29 days'`, to: sql`now() at time zone ${zone}` },
    last_90d: { from: sql`${today} - interval '89 days'`, to: sql`now() at time zone ${zone}` },
    this_month: { from: month, to: sql`now() at time zone ${zone}` },
    last_month: { from: sql`${month} - interval '1 month'`, to: month },
  }
  const e = exprs[period]
  const rows = await tx.execute<
    { from_at: Date | string; to_at: Date | string } & Record<string, unknown>
  >(sql`
    select (${e.from}) at time zone ${zone} as from_at, (${e.to}) at time zone ${zone} as to_at`)
  const row = rows[0]
  return { from: new Date(row?.from_at ?? Date.now()), to: new Date(row?.to_at ?? Date.now()) }
}

interface ActivityRow {
  user_id: string | null
  leads_attended: number
  replies_sent: number
}

/** Leads distintos atendidos y respuestas escritas desde el panel, por persona (y total). */
async function repliesByUser(tx: Tx, tenantId: string, b: Bounds) {
  const rows = await tx.execute<ActivityRow & Record<string, unknown>>(sql`
    select m.sender_user_id as user_id,
           count(distinct c.lead_id)::int as leads_attended,
           count(*)::int as replies_sent
      from public.messages m
      join public.conversations c on c.id = m.conversation_id
     where m.tenant_id = ${tenantId}
       and m.role = 'assistant' and m.sender_user_id is not null
       and m.created_at >= ${b.from.toISOString()}::timestamptz
       and m.created_at < ${b.to.toISOString()}::timestamptz
     group by grouping sets ((m.sender_user_id), ())`)
  return rows
}

interface AppointmentRow {
  user_id: string | null
  /** Fila del total del equipo (las citas sin asesor también traen `user_id` nulo). */
  total: boolean
  scheduled: number
  completed: number
  no_show: number
}

async function appointmentsByUser(tx: Tx, tenantId: string, b: Bounds) {
  const from = sql`${b.from.toISOString()}::timestamptz`
  const to = sql`${b.to.toISOString()}::timestamptz`
  const rows = await tx.execute<AppointmentRow & Record<string, unknown>>(sql`
    select a.assigned_to as user_id, (grouping(a.assigned_to) = 1) as total,
           count(*) filter (where a.created_at >= ${from} and a.created_at < ${to})::int as scheduled,
           count(*) filter (where a.status = 'completed' and a.scheduled_at >= ${from} and a.scheduled_at < ${to})::int as completed,
           count(*) filter (where a.status = 'no_show' and a.scheduled_at >= ${from} and a.scheduled_at < ${to})::int as no_show
      from public.appointments a
     where a.tenant_id = ${tenantId}
       and ((a.created_at >= ${from} and a.created_at < ${to})
         or (a.scheduled_at >= ${from} and a.scheduled_at < ${to}))
     group by grouping sets ((a.assigned_to), ())`)
  return rows
}

interface ResponseRow {
  user_id: string | null
  median_minutes: number | null
  n: number
}

/**
 * Tiempo de respuesta: se agrupan los mensajes (cliente / equipo+IA, sin avisos del sistema) en
 * rachas consecutivas de la conversación; la primera respuesta de una racha del equipo cuenta
 * contra el PRIMER mensaje de la racha del cliente anterior. Solo cuentan las respuestas de una
 * persona con usuario (la del panel) escritas dentro del período.
 */
async function responseTimes(tx: Tx, tenantId: string, b: Bounds) {
  const lookback = sql`${b.from.toISOString()}::timestamptz - ${`${LOOKBACK_DAYS} days`}::interval`
  const to = sql`${b.to.toISOString()}::timestamptz`
  const rows = await tx.execute<ResponseRow & Record<string, unknown>>(sql`
    with msgs as (
      select m.conversation_id, m.id, m.created_at, m.sender_user_id,
             (m.role = 'user') as is_user
        from public.messages m
       where m.tenant_id = ${tenantId}
         and m.role in ('user', 'assistant')
         and m.created_at >= ${lookback}
         and m.created_at < ${to}
    ),
    flagged as (
      select *, case when is_user is distinct from lag(is_user) over w then 1 else 0 end as changed
        from msgs
      window w as (partition by conversation_id order by created_at, id)
    ),
    runs as (
      select *, sum(changed) over (partition by conversation_id order by created_at, id) as grp
        from flagged
    ),
    ranked as (
      select *, row_number() over (partition by conversation_id, grp order by created_at, id) as pos
        from runs
    ),
    customer_runs as (
      select conversation_id, grp, min(created_at) as first_at
        from ranked where is_user group by conversation_id, grp
    ),
    replies as (
      select r.sender_user_id as user_id,
             extract(epoch from (r.created_at - cr.first_at)) / 60.0 as minutes
        from ranked r
        join customer_runs cr on cr.conversation_id = r.conversation_id and cr.grp = r.grp - 1
       where not r.is_user and r.pos = 1 and r.sender_user_id is not null
         and r.created_at >= ${b.from.toISOString()}::timestamptz
         and r.created_at - cr.first_at <= ${`${MAX_RESPONSE_DAYS} days`}::interval
    )
    select user_id,
           (percentile_cont(0.5) within group (order by minutes))::float8 as median_minutes,
           count(*)::int as n
      from replies
     group by grouping sets ((user_id), ())`)
  return rows
}

interface AdvisorRow {
  id: string
  full_name: string
  avatar_url: string | null
}

async function advisors(tx: Tx, tenantId: string) {
  return tx.execute<AdvisorRow & Record<string, unknown>>(sql`
    select id, full_name, avatar_url
      from public.users
     where tenant_id = ${tenantId} and role in ('admin', 'agent')
     order by full_name`)
}

function metricsOf(
  a: ActivityRow | undefined,
  p: AppointmentRow | undefined,
  r: ResponseRow | undefined,
): DashboardReportMetrics {
  return {
    leadsAttended: a?.leads_attended ?? 0,
    repliesSent: a?.replies_sent ?? 0,
    appointmentsScheduled: p?.scheduled ?? 0,
    appointmentsCompleted: p?.completed ?? 0,
    appointmentsNoShow: p?.no_show ?? 0,
    medianResponseMinutes:
      r?.median_minutes == null ? null : Math.round(r.median_minutes * 10) / 10,
    responseCount: r?.n ?? 0,
  }
}

const activityScore = (m: DashboardReportMetrics) =>
  m.leadsAttended + m.appointmentsScheduled + m.appointmentsCompleted + m.responseCount

export async function getReports(
  scope: Scope,
  period: DashboardReportPeriod,
): Promise<DashboardReports> {
  const tenantId = scope.auth.tenant.id
  const role = scope.auth.role
  return scope.db.read(async (tx) => {
    const tz = safeTimezone(await tenantTimezone(tx, tenantId))
    const bounds = await periodBounds(tx, tz, period)
    const [replies, appts, times, team, surveys] = await Promise.all([
      repliesByUser(tx, tenantId, bounds),
      appointmentsByUser(tx, tenantId, bounds),
      responseTimes(tx, tenantId, bounds),
      role === 'read_only' ? Promise.resolve([] as AdvisorRow[]) : advisors(tx, tenantId),
      surveyReports(tx, tenantId, bounds, { role, userId: scope.auth.userId }),
    ])
    // Fila de una persona (`user_id`) o, sin id, la del total del equipo.
    const by = <T extends { user_id: string | null; total?: boolean }>(
      rows: Iterable<T>,
      id: string | null,
    ) =>
      [...rows].find((r) =>
        id === null ? (r.total ?? r.user_id === null) : r.user_id === id && !r.total,
      )
    const rows: AdvisorReportRow[] = [...team]
      .map((u) => ({
        userId: u.id,
        fullName: u.full_name,
        avatarUrl: u.avatar_url,
        ...metricsOf(by(replies, u.id), by(appts, u.id), by(times, u.id)),
      }))
      // Solo quien tuvo actividad en el período (o quien consulta su propia fila).
      .filter((r) => activityScore(r) > 0 || (role === 'agent' && r.userId === scope.auth.userId))
      .sort(
        (a, b) => b.leadsAttended - a.leadsAttended || a.fullName.localeCompare(b.fullName, 'es'),
      )
    const visible =
      role === 'admin'
        ? rows
        : role === 'agent'
          ? rows.filter((r) => r.userId === scope.auth.userId)
          : []
    return {
      generatedAt: new Date().toISOString(),
      timezone: tz,
      period,
      from: bounds.from.toISOString(),
      to: bounds.to.toISOString(),
      visibility: role === 'admin' ? 'team' : role === 'agent' ? 'own' : 'totals',
      totals: metricsOf(by(replies, null), by(appts, null), by(times, null)),
      advisors: visible,
      surveys,
    }
  })
}
