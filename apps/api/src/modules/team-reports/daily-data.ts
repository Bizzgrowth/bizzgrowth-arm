import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { VERIFIED_LEAD_SQL } from '../leads/review-sql'
import { type DailyData, type DailyVisit, MAX_VISITS } from './daily-text'

/*
 * Cifras del resumen diario en UNA consulta, dentro de la transacción RLS de la
 * inmobiliaria (nunca ve datos de otra). «Hoy» y «mañana» en su zona horaria.
 *  - Clientes nuevos: leads que cuentan en las métricas (`VERIFIED_LEAD_SQL`: sin spam, sin equipo)
 *    que pasaron a ser leads en las últimas 24 h.
 *  - Citas de hoy y de mañana: agendadas, confirmadas, por aprobar del propietario o ya realizadas
 *    (no las canceladas ni las de inasistencia).
 *  - Chats esperando: conversaciones abiertas (no grupos) cuyo último mensaje es del cliente desde
 *    hace más de `WAITING_MINUTES` (ni el Empleado IA ni una persona le respondió).
 *  - Escalaciones abiertas: `open` o `in_progress` (y cuántas son críticas).
 */

export const WAITING_MINUTES = 10

const COUNTED_STATUSES = sql.raw(`('scheduled', 'confirmed', 'pending_approval', 'completed')`)

interface CountsRow {
  new_leads: number
  appts_today: number
  appts_tomorrow: number
  waiting: number
  esc_open: number
  esc_critical: number
  [key: string]: unknown
}

interface VisitRow {
  scheduled_at: Date | string
  status: string
  client: string | null
  property: string | null
  advisor: string | null
  [key: string]: unknown
}

export function formatTime(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)
}

export function formatDateLabel(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
    .format(d)
    .replace(',', '')
}

export async function queryDailyData(
  tx: Tx,
  p: { timeZone: string; now: Date; panelUrl: string },
): Promise<Omit<DailyData, 'demand'>> {
  const zone = sql`${p.timeZone}::text`
  const now = sql`${p.now.toISOString()}::timestamptz`
  const bounds = sql`
    (date_trunc('day', ${now} at time zone ${zone}) at time zone ${zone}) as today_start,
    ((date_trunc('day', ${now} at time zone ${zone}) + interval '1 day') at time zone ${zone}) as tomorrow_start,
    ((date_trunc('day', ${now} at time zone ${zone}) + interval '2 days') at time zone ${zone}) as after_start`
  const [counts] = await tx.execute<CountsRow>(sql`
    with b as (select ${bounds})
    select
      (select count(*)::int from public.leads
        where ${VERIFIED_LEAD_SQL} and lead_since >= ${now} - interval '24 hours') as new_leads,
      (select count(*)::int from public.appointments a, b
        where a.scheduled_at >= b.today_start and a.scheduled_at < b.tomorrow_start
          and a.status in ${COUNTED_STATUSES}) as appts_today,
      (select count(*)::int from public.appointments a, b
        where a.scheduled_at >= b.tomorrow_start and a.scheduled_at < b.after_start
          and a.status in ${COUNTED_STATUSES}) as appts_tomorrow,
      (select count(*)::int from public.conversations c
        where c.status <> 'closed' and c.group_id is null and c.last_message_role = 'user'
          and c.last_inbound_at <= ${now} - make_interval(mins => ${WAITING_MINUTES})
          and c.lead_id in (select id from public.leads where ${VERIFIED_LEAD_SQL})) as waiting,
      (select count(*)::int from public.escalations
        where status in ('open', 'in_progress')) as esc_open,
      (select count(*)::int from public.escalations
        where status in ('open', 'in_progress') and priority = 'critical') as esc_critical
  `)
  const visits = await tx.execute<VisitRow>(sql`
    with b as (select ${bounds})
    select a.scheduled_at, a.status,
      coalesce(nullif(trim(l.name), ''), 'Cliente sin nombre') as client,
      p.title as property, u.full_name as advisor
    from public.appointments a
    cross join b
    join public.leads l on l.id = a.lead_id
    left join public.properties p on p.id = a.property_id
    left join public.users u on u.id = a.assigned_to
    where a.scheduled_at >= b.today_start and a.scheduled_at < b.tomorrow_start
      and a.status in ${COUNTED_STATUSES}
    order by a.scheduled_at, a.id
    limit ${MAX_VISITS}
  `)
  return {
    dateLabel: formatDateLabel(p.now, p.timeZone),
    newLeads: counts?.new_leads ?? 0,
    appointmentsToday: counts?.appts_today ?? 0,
    appointmentsTomorrow: counts?.appts_tomorrow ?? 0,
    waitingChats: counts?.waiting ?? 0,
    openEscalations: counts?.esc_open ?? 0,
    criticalEscalations: counts?.esc_critical ?? 0,
    visits: [...visits].map(
      (v): DailyVisit => ({
        time: formatTime(new Date(v.scheduled_at), p.timeZone),
        client: v.client ?? 'Cliente sin nombre',
        property: v.property,
        advisor: v.advisor,
        status: v.status,
      }),
    ),
    panelUrl: p.panelUrl,
  }
}
