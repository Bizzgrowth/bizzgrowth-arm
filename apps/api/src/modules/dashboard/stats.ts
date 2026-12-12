import {
  type DashboardStats,
  ESCALATION_PRIORITIES,
  escalationReasonText,
  LEAD_SOURCES,
  LEAD_STATUSES,
  PROPERTY_TYPES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import type { Scope } from '../../lib/scope'
import { createTtlCache } from '../../lib/ttl-cache'
import { tenantTimezone } from '../appointments/repo'
import { safeTimezone } from '../appointments/rules'
import { leadAvatarPath } from '../inbox/avatar-url'
import { VERIFIED_LEAD_SQL } from '../leads/review-sql'
import { querySeries } from './stats-series'

/*
 * `GET /v1/dashboard/stats`: TODOS los agregados en UNA consulta (CTE) dentro de una
 * transacción de solo lectura con RLS (v1 descargaba todas las filas al navegador).
 * "Hoy" y "esta semana" (lunes a domingo) en la zona horaria del tenant.
 */

interface StatsRow {
  p_total: number
  p_active: number
  p_sale: number
  p_rent: number
  p_sale_value: number
  p_rent_value: number
  p_by_type: Record<string, number>
  l_total: number
  l_new30: number
  l_prev30: number
  l_won: number
  l_lost: number
  l_avg_score: number | null
  l_uncontacted: number
  l_by_status: Record<string, number>
  l_by_source: Record<string, number>
  l_by_week: { weekStart: string; count: number }[]
  a_today: number
  a_week: number
  a_upcoming: number
  a_pending: number
  e_open: number
  e_in_progress: number
  e_critical: number
  e_by_priority: Record<string, number>
  recent_leads: {
    id: string
    name: string | null
    phone: string | null
    channel: string
    avatarVersion: string | null
    status: string
    createdAt: string
  }[]
  recent_activity: {
    type: 'lead' | 'appointment' | 'escalation'
    id: string
    title: string
    at: string
  }[]
}

async function queryStats(tx: Tx, tz: string): Promise<StatsRow> {
  const zone = sql`${tz}::text`
  const rows = await tx.execute<StatsRow & Record<string, unknown>>(sql`
    with
    b as (
      select
        (date_trunc('day', now() at time zone ${zone}) at time zone ${zone}) as today_start,
        ((date_trunc('day', now() at time zone ${zone}) + interval '1 day') at time zone ${zone}) as tomorrow_start,
        (date_trunc('week', now() at time zone ${zone}) at time zone ${zone}) as week_start,
        ((date_trunc('week', now() at time zone ${zone}) + interval '7 days') at time zone ${zone}) as next_week_start,
        date_trunc('week', now() at time zone ${zone}) - interval '7 weeks' as first_week_local
    ),
    -- solo leads verificados (los "Me interesa" del portal sin señal real no inflan nada).
    -- UNA pasada por los leads (grouping sets: totales, por estado y por origen). Antes un
    -- CTE con TODAS las columnas de todos los leads se materializaba y se recorría 6 veces.
    la as (
      select grouping(status) as g_status, grouping(source) as g_source, status, source,
        count(*)::int as n,
        count(*) filter (where created_at >= now() - interval '30 days')::int as new30,
        count(*) filter (where created_at >= now() - interval '60 days' and created_at < now() - interval '30 days')::int as prev30,
        count(*) filter (where status = 'won')::int as won,
        count(*) filter (where status = 'lost')::int as lost,
        round(avg(score)::numeric, 1)::float8 as avg_score,
        count(*) filter (where status = 'new' or last_contact_at is null)::int as uncontacted
      from public.leads where ${VERIFIED_LEAD_SQL}
      group by grouping sets ((status), (source), ())
    ),
    p as (
      select
        count(*)::int as total,
        count(*) filter (where status = 'active')::int as active,
        count(*) filter (where status = 'active' and (is_for_sale or operation_type = 'sale'))::int as sale,
        count(*) filter (where status = 'active' and (is_for_rent or operation_type = 'rent'))::int as rent,
        coalesce(sum(price) filter (where status = 'active' and (is_for_sale or operation_type = 'sale')), 0)::float8 as sale_value,
        coalesce(sum(coalesce(rent_price, price)) filter (where status = 'active' and (is_for_rent or operation_type = 'rent')), 0)::float8 as rent_value
      from public.properties
    ),
    p_type as (
      select coalesce(jsonb_object_agg(property_type, n), '{}'::jsonb) as v
      from (select property_type, count(*)::int as n from public.properties where status = 'active' group by 1) x
    ),
    l as (
      select coalesce(max(n), 0) as total, coalesce(max(new30), 0) as new30, coalesce(max(prev30), 0) as prev30,
             coalesce(max(won), 0) as won, coalesce(max(lost), 0) as lost, max(avg_score) as avg_score,
             coalesce(max(uncontacted), 0) as uncontacted
      from la where g_status = 1 and g_source = 1
    ),
    l_status as (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) as v from la where g_status = 0
    ),
    l_source as (
      select coalesce(jsonb_object_agg(source, n), '{}'::jsonb) as v from la where g_source = 0
    ),
    l_week as (
      select coalesce(jsonb_agg(jsonb_build_object('weekStart', to_char(w.wk, 'YYYY-MM-DD'), 'count', coalesce(c.n, 0)) order by w.wk), '[]'::jsonb) as v
      from b,
      lateral generate_series(b.first_week_local, date_trunc('week', now() at time zone ${zone}), interval '1 week') as w(wk)
      left join (
        select date_trunc('week', created_at at time zone ${zone}) as wk, count(*)::int as n
        from public.leads
        -- la cota en línea (no desde el CTE) para que sea un rango del índice por fecha.
        where ${VERIFIED_LEAD_SQL}
          and created_at >= ((date_trunc('week', now() at time zone ${zone}) - interval '7 weeks') at time zone ${zone})
        group by 1
      ) c on c.wk = w.wk
    ),
    a as (
      select
        count(*) filter (where scheduled_at >= b.today_start and scheduled_at < b.tomorrow_start and status not in ('cancelled'))::int as today,
        count(*) filter (where scheduled_at >= b.week_start and scheduled_at < b.next_week_start and status in ('scheduled', 'confirmed', 'pending_approval'))::int as week,
        count(*) filter (where scheduled_at >= now() and status in ('scheduled', 'confirmed', 'pending_approval'))::int as upcoming,
        count(*) filter (where status = 'pending_approval')::int as pending
      from public.appointments, b
    ),
    e as (
      select
        count(*) filter (where status = 'open')::int as open,
        count(*) filter (where status = 'in_progress')::int as in_progress,
        count(*) filter (where status in ('open', 'in_progress') and priority = 'critical')::int as critical
      from public.escalations
    ),
    e_priority as (
      select coalesce(jsonb_object_agg(priority, n), '{}'::jsonb) as v
      from (
        select priority, count(*)::int as n from public.escalations
        where status in ('open', 'in_progress') group by 1
      ) x
    ),
    recent_leads as (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'status', status,
        'channel', channel, 'avatarVersion', avatar_version,
        'createdAt', to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by created_at desc, id desc), '[]'::jsonb) as v
      from (select id, name, phone, status, channel, created_at,
                   (select left(md5(a.thumb_key), 12) from public.contact_avatars a
                     where a.lead_id = leads.id and a.thumb_key is not null) as avatar_version
              from public.leads where ${VERIFIED_LEAD_SQL}
            order by created_at desc nulls last, id desc limit 5) x
    ),
    activity as (
      select coalesce(jsonb_agg(jsonb_build_object('type', type, 'id', id, 'title', title,
        'at', to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by at desc, id desc), '[]'::jsonb) as v
      from (
        select * from (
          -- cada rama toma sus 10 más recientes por índice ANTES de unir otras tablas.
          (select 'lead' as type, id, 'Nuevo lead: ' || coalesce(name, phone, 'cliente sin número') as title, created_at as at
             from public.leads where ${VERIFIED_LEAD_SQL} order by created_at desc nulls last, id desc limit 10)
          union all
          (select 'appointment', ap.id,
                  'Cita ' || case ap.status when 'pending_approval' then 'pendiente de aprobación' when 'confirmed' then 'confirmada' else 'agendada' end
                  || ': ' || coalesce(ld.name, ld.phone, 'cliente sin número'), ap.created_at
             from (select id, status, lead_id, created_at from public.appointments
                   order by created_at desc, id desc limit 10) ap
             join public.leads ld on ld.id = ap.lead_id
             order by ap.created_at desc, ap.id desc limit 10)
          union all
          (select 'escalation', id, coalesce(ticket_number, '') || E'\u001f' || left(coalesce(reason, ''), 200), created_at
             from public.escalations order by created_at desc, id desc limit 10)
        ) u order by at desc, id desc limit 10
      ) y
    )
    select
      p.total as p_total, p.active as p_active, p.sale as p_sale, p.rent as p_rent,
      p.sale_value as p_sale_value, p.rent_value as p_rent_value, p_type.v as p_by_type,
      l.total as l_total, l.new30 as l_new30, l.prev30 as l_prev30, l.won as l_won, l.lost as l_lost,
      l.avg_score as l_avg_score, l.uncontacted as l_uncontacted,
      l_status.v as l_by_status, l_source.v as l_by_source, l_week.v as l_by_week,
      a.today as a_today, a.week as a_week, a.upcoming as a_upcoming, a.pending as a_pending,
      e.open as e_open, e.in_progress as e_in_progress, e.critical as e_critical, e_priority.v as e_by_priority,
      recent_leads.v as recent_leads, activity.v as recent_activity
    from p, p_type, l, l_status, l_source, l_week, a, e, e_priority, recent_leads, activity`)
  const row = rows[0]
  if (!row) throw new Error('Sin resultado de estadísticas')
  return row
}

function fill<K extends string>(
  keys: readonly K[],
  src: Record<string, number>,
): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, Number(src[k] ?? 0)])) as Record<K, number>
}

/**
 * Título legible de la actividad. Las escalaciones llegan como `ticket␟motivo` crudo y aquí
 * se arma "Escalación ESC-0001: <motivo en español>" (antes salía el código crudo).
 */
function activityItem(a: StatsRow['recent_activity'][number]): StatsRow['recent_activity'][number] {
  if (a.type !== 'escalation') return a
  const [ticket = '', reason = ''] = a.title.split('\u001f')
  const text = escalationReasonText(reason)
  return { ...a, title: ticket ? `Escalación ${ticket}: ${text}` : `Escalación: ${text}` }
}

const pct = (num: number, den: number) => (den === 0 ? null : Math.round((num / den) * 1000) / 10)

const statsCache = createTtlCache<DashboardStats>()

/**
 * Estadísticas del tenant. `cacheSeconds` > 0 = caché corta por tenant: los agregados
 * recorren todo el tenant y el panel los pide en cada visita; la cifra puede ir hasta ese tiempo
 * por detrás (`generatedAt`). Todos los roles ven lo mismo (el enmascarado va después, en la ruta).
 */
export async function getStats(scope: Scope, cacheSeconds = 0): Promise<DashboardStats> {
  return statsCache.get(scope.auth.tenant.id, cacheSeconds * 1000, () => computeStats(scope))
}

async function computeStats(scope: Scope): Promise<DashboardStats> {
  return scope.db.read(async (tx) => {
    const tz = safeTimezone(await tenantTimezone(tx, scope.auth.tenant.id))
    const r = await queryStats(tx, tz)
    const series = await querySeries(tx, tz)
    return {
      generatedAt: new Date().toISOString(),
      timezone: tz,
      properties: {
        total: r.p_total,
        active: r.p_active,
        forSale: r.p_sale,
        forRent: r.p_rent,
        saleValue: Number(r.p_sale_value),
        monthlyRentValue: Number(r.p_rent_value),
        byType: fill(PROPERTY_TYPES, r.p_by_type),
      },
      leads: {
        total: r.l_total,
        newLast30d: r.l_new30,
        newPrevious30d: r.l_prev30,
        trendPct: r.l_prev30 === 0 ? null : pct(r.l_new30 - r.l_prev30, r.l_prev30),
        won: r.l_won,
        lost: r.l_lost,
        conversionRate: pct(r.l_won, r.l_won + r.l_lost),
        avgScore: r.l_avg_score === null ? null : Number(r.l_avg_score),
        uncontacted: r.l_uncontacted,
        byStatus: fill(LEAD_STATUSES, r.l_by_status),
        bySource: fill(LEAD_SOURCES, r.l_by_source),
        byWeek: r.l_by_week.map((w) => ({ weekStart: w.weekStart, count: Number(w.count) })),
      },
      appointments: {
        today: r.a_today,
        thisWeek: r.a_week,
        upcoming: r.a_upcoming,
        pendingApproval: r.a_pending,
      },
      escalations: {
        open: r.e_open,
        inProgress: r.e_in_progress,
        critical: r.e_critical,
        byPriority: fill(ESCALATION_PRIORITIES, r.e_by_priority),
      },
      recentLeads: r.recent_leads.map(({ avatarVersion, ...l }) => ({
        ...l,
        channel: l.channel as DashboardStats['recentLeads'][number]['channel'],
        avatarUrl: avatarVersion ? leadAvatarPath(l.id, 'thumb', avatarVersion) : null,
        status: l.status as DashboardStats['recentLeads'][number]['status'],
      })),
      recentActivity: r.recent_activity.map(activityItem),
      ...series,
    }
  })
}
