import type { SurveyReportRow, SurveyReports } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'

/*
 * Sección `surveys` de `GET /v1/dashboard/reports`: encuestas de satisfacción de las visitas
 * del período (por FECHA DE LA VISITA, como «Citas realizadas»). Mismas reglas de rol que el resto
 * del reporte, aplicadas ANTES de responder (nunca se calcula para otro lo que el rol no ve):
 *  - administrador: totales, cada asesor, cada inmueble y los últimos comentarios;
 *  - asesor: solo las encuestas de SUS citas (totales, su fila, sus inmuebles y comentarios);
 *  - solo lectura: solo los totales del equipo (sin filas ni comentarios de clientes).
 * Los comentarios no llevan datos del cliente (solo calificación y texto).
 */

const MAX_ROWS = 10
const MAX_COMMENTS = 5

type Role = 'admin' | 'agent' | 'read_only' | string
type Row = { id: string; name: string; answered: number; average: number | null } & Record<
  string,
  unknown
>

export async function surveyReports(
  tx: Tx,
  tenantId: string,
  bounds: { from: Date; to: Date },
  viewer: { role: Role; userId: string },
): Promise<SurveyReports> {
  const own = viewer.role === 'agent' ? sql`and s.assigned_to = ${viewer.userId}::uuid` : sql``
  const base = sql`
    from public.visit_surveys s
    join public.appointments a on a.id = s.appointment_id
    where s.tenant_id = ${tenantId}::uuid and s.status in ('sent', 'answered')
      and a.scheduled_at >= ${bounds.from.toISOString()}::timestamptz
      and a.scheduled_at < ${bounds.to.toISOString()}::timestamptz
      ${own}`
  const [totals] = await tx.execute<
    { sent: number; answered: number; average: number | null } & Record<string, unknown>
  >(sql`
    select count(*)::int as sent, count(s.rating)::int as answered,
           round(avg(s.rating)::numeric, 2)::float as average ${base}`)
  const empty: SurveyReports = {
    sent: totals?.sent ?? 0,
    answered: totals?.answered ?? 0,
    average: totals?.average ?? null,
    comments: [],
    byAdvisor: [],
    byProperty: [],
  }
  if (viewer.role === 'read_only' || !totals?.answered) return empty
  const [advisors, props, comments] = await Promise.all([
    tx.execute<Row>(sql`
        select s.assigned_to as id, coalesce(u.full_name, 'Asesor') as name,
               count(s.rating)::int as answered, round(avg(s.rating)::numeric, 2)::float as average
        from public.visit_surveys s
        join public.appointments a on a.id = s.appointment_id
        left join public.users u on u.id = s.assigned_to
        where s.tenant_id = ${tenantId}::uuid and s.rating is not null and s.assigned_to is not null
          and a.scheduled_at >= ${bounds.from.toISOString()}::timestamptz
          and a.scheduled_at < ${bounds.to.toISOString()}::timestamptz ${own}
        group by s.assigned_to, u.full_name
        order by count(s.rating) desc, u.full_name
        limit ${MAX_ROWS}`),
    tx.execute<Row>(sql`
      select s.property_id as id, coalesce(p.title, 'Inmueble') as name,
             count(s.rating)::int as answered, round(avg(s.rating)::numeric, 2)::float as average
      from public.visit_surveys s
      join public.appointments a on a.id = s.appointment_id
      left join public.properties p on p.id = s.property_id
      where s.tenant_id = ${tenantId}::uuid and s.rating is not null and s.property_id is not null
        and a.scheduled_at >= ${bounds.from.toISOString()}::timestamptz
        and a.scheduled_at < ${bounds.to.toISOString()}::timestamptz ${own}
      group by s.property_id, p.title
      order by count(s.rating) desc, p.title
      limit ${MAX_ROWS}`),
    tx.execute<{ rating: number; comment: string } & Record<string, unknown>>(sql`
      select s.rating::int as rating, s.comment ${base}
        and s.rating is not null and s.comment is not null
      order by s.answered_at desc limit ${MAX_COMMENTS}`),
  ])
  const rows = (list: Iterable<Row>) =>
    [...list].map(
      (r): SurveyReportRow => ({
        id: r.id,
        name: r.name,
        answered: r.answered,
        average: r.average,
      }),
    )
  return {
    ...empty,
    comments: [...comments].map((c) => ({ rating: c.rating, comment: c.comment })),
    byAdvisor: rows(advisors),
    byProperty: rows(props),
  }
}
