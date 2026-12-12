import type { DashboardStats } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { leadAvatarPath } from '../inbox/avatar-url'
import { VERIFIED_LEAD_SQL } from '../leads/review-sql'

/*
 * Series del dashboard: 12 semanas de leads, citas y propiedades para la gráfica de área
 * y las mini-gráficas de los KPI, y las próximas citas. Aparte de `stats.ts` para no inflarlo;
 * corre en la MISMA transacción de solo lectura con RLS (solo ve el tenant del usuario).
 * Semanas de lunes a domingo en la zona horaria del tenant.
 *
 * Coordinación: si los leads "sin verificar" del portal dejan de contar en las métricas,
 * el mismo filtro aplica a `LEADS_COUNTED` (es la serie de leads nuevos por semana).
 */

export const SERIES_WEEKS = 12

/** Condición de los leads que cuentan en la serie semanal: solo verificados. */
const LEADS_COUNTED = VERIFIED_LEAD_SQL

export type DashboardSeries = Pick<DashboardStats, 'trends' | 'upcomingAppointments'>

interface WeekRow {
  week: string
  leads: number
  appointments: number
  properties: number
}

interface UpcomingRow {
  id: string
  scheduled_at: string
  duration_minutes: number
  status: DashboardStats['upcomingAppointments'][number]['status']
  lead_id: string
  lead_name: string | null
  phone: string | null
  lead_channel: DashboardStats['upcomingAppointments'][number]['leadChannel']
  avatar_version: string | null
  property_title: string | null
}

async function weeklySeries(tx: Tx, tz: string): Promise<DashboardStats['trends']> {
  const zone = sql`${tz}::text`
  const span = sql`${`${SERIES_WEEKS - 1} weeks`}::interval`
  // cotas en línea (no desde el CTE `b`) para que cada tabla use su índice por fecha.
  const firstAt = sql`((date_trunc('week', now() at time zone ${zone}) - ${span}) at time zone ${zone})`
  const endAt = sql`((date_trunc('week', now() at time zone ${zone}) + interval '7 days') at time zone ${zone})`
  const rows = await tx.execute<WeekRow & Record<string, unknown>>(sql`
    with
    b as (
      select
        date_trunc('week', now() at time zone ${zone}) - ${span} as first_local,
        (date_trunc('week', now() at time zone ${zone}) - ${span}) at time zone ${zone} as first_at,
        (date_trunc('week', now() at time zone ${zone}) + interval '7 days') at time zone ${zone} as end_at
    ),
    w as (
      select generate_series(b.first_local, b.first_local + ${span}, interval '1 week') as wk from b
    ),
    l as (
      select date_trunc('week', created_at at time zone ${zone}) as wk, count(*)::int as n
      from public.leads
      where created_at >= ${firstAt} and created_at < ${endAt} and ${LEADS_COUNTED}
      group by 1
    ),
    a as (
      select date_trunc('week', scheduled_at at time zone ${zone}) as wk, count(*)::int as n
      from public.appointments
      where scheduled_at >= ${firstAt} and scheduled_at < ${endAt} and status <> 'cancelled'
      group by 1
    ),
    p as (
      select date_trunc('week', created_at at time zone ${zone}) as wk, count(*)::int as n
      from public.properties
      where created_at >= ${firstAt} and created_at < ${endAt}
      group by 1
    )
    select to_char(w.wk, 'YYYY-MM-DD') as week,
           coalesce(l.n, 0)::int as leads,
           coalesce(a.n, 0)::int as appointments,
           coalesce(p.n, 0)::int as properties
    from w
    left join l on l.wk = w.wk
    left join a on a.wk = w.wk
    left join p on p.wk = w.wk
    order by w.wk`)
  return {
    weeks: rows.map((r) => r.week),
    leads: rows.map((r) => Number(r.leads)),
    appointments: rows.map((r) => Number(r.appointments)),
    properties: rows.map((r) => Number(r.properties)),
  }
}

async function upcomingAppointments(tx: Tx): Promise<DashboardStats['upcomingAppointments']> {
  const rows = await tx.execute<UpcomingRow & Record<string, unknown>>(sql`
    select ap.id,
           to_char(ap.scheduled_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as scheduled_at,
           ap.duration_minutes, ap.status, ap.lead_id,
           ld.name as lead_name, ld.phone, ld.channel as lead_channel, pr.title as property_title,
           (select left(md5(av.thumb_key), 12) from public.contact_avatars av
             where av.lead_id = ld.id and av.thumb_key is not null) as avatar_version
    from (
      -- las 5 primeras por índice ANTES de unir leads y propiedades (antes se unían todas
      -- las citas activas del tenant). La cota de 24 h (duración máxima de una cita) deja usar
      -- el índice por fecha; la condición exacta sigue abajo.
      select * from public.appointments
      where status in ('scheduled', 'confirmed', 'pending_approval')
        and scheduled_at >= now() - interval '24 hours'
        and scheduled_at + make_interval(mins => duration_minutes) >= now()
      order by scheduled_at, id
      limit 5
    ) ap
    join public.leads ld on ld.id = ap.lead_id
    left join public.properties pr on pr.id = ap.property_id
    order by ap.scheduled_at, ap.id`)
  return rows.map((r) => ({
    id: r.id,
    scheduledAt: r.scheduled_at,
    durationMinutes: Number(r.duration_minutes),
    status: r.status,
    leadId: r.lead_id,
    leadName: r.lead_name,
    phone: r.phone,
    leadChannel: r.lead_channel,
    avatarUrl: r.avatar_version ? leadAvatarPath(r.lead_id, 'thumb', r.avatar_version) : null,
    propertyTitle: r.property_title,
  }))
}

/** Series y próximas citas (dentro de la transacción de `getStats`). */
export async function querySeries(tx: Tx, tz: string): Promise<DashboardSeries> {
  return {
    trends: await weeklySeries(tx, tz),
    upcomingAppointments: await upcomingAppointments(tx),
  }
}
