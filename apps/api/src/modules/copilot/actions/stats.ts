import {
  type DashboardStats,
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  type LeadSource,
  type LeadStatus,
  propertyListQuerySchema,
} from '@inmobiliaria/contracts'
import { slotLabel } from '../../appointments/slot-time'
import { getStats } from '../../dashboard/stats'
import * as propertiesRepo from '../../properties/repo'
import { bold } from '../format'
import { resolvePeriod } from '../period'
import { periodStats } from './stats-period'
import type { ActionCtx, QueryDef, QueryResult } from './types'

/*
 * ESTADÍSTICAS por WhatsApp, las MISMAS del Dashboard del panel: `getStats` (mismo servicio,
 * misma RLS, mismo permiso `dashboard:read` del rol con que actúa la persona) y, para «qué
 * apartamento tiene más interés», el MISMO listado de Propiedades (`assistantShownCount` = clientes
 * a los que el Empleado IA se lo mostró; `viewCount` = visitas a la ficha en el portal), solo si el
 * rol tiene `properties:read`. Nada se inventa: lo que el panel no mide (p. ej. visitas por mes) se
 * dice que no se tiene. El texto lo arma el servidor (no vuelve a la IA).
 * con `period` («hoy», «esta semana»…) SOLO las cifras de ese periodo (`stats-period.ts`);
 * sin periodo, el resumen del Dashboard. Ninguna cuenta a una persona del equipo como cliente.
 */

const TOP_INTEREST = 5

const counts = <K extends string>(rec: Record<K, number>, labels: Record<K, string>) =>
  (Object.entries(rec) as [K, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${labels[k] ?? k} ${n}`)
    .join(' · ')

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function leadLines(l: DashboardStats['leads']): string[] {
  const byStatus = counts(l.byStatus, LEAD_STATUS_LABELS as Record<LeadStatus, string>)
  const bySource = counts(l.bySource, LEAD_SOURCE_LABELS as Record<LeadSource, string>)
  const closed = l.won + l.lost
  return [
    `👥 Clientes: ${bold(String(l.total))} · nuevos en los últimos 30 días: ${l.newLast30d} (en los 30 anteriores: ${l.newPrevious30d}) · sin contactar: ${l.uncontacted}`,
    ...(byStatus ? [`• Por estado: ${byStatus}`] : []),
    ...(bySource ? [`• Por origen: ${bySource}`] : []),
    closed && l.conversionRate !== null
      ? `• Conversión (ganados de los cerrados): ${String(l.conversionRate).replace('.', ',')} % (${plural(l.won, 'ganado', 'ganados')}, ${plural(l.lost, 'perdido', 'perdidos')})`
      : '• Conversión: todavía no hay negocios cerrados (ganados o perdidos) para calcularla.',
  ]
}

async function interestLines(ctx: ActionCtx): Promise<string[]> {
  if (!ctx.scope.can('properties:read')) return []
  const q = propertyListQuerySchema.parse({ pageSize: 100, sort: 'updatedAt' })
  const { rows } = await ctx.scope.db.read((tx) => propertiesRepo.list(tx, q))
  const views = rows.reduce((acc, p) => acc + p.viewCount, 0)
  const top = rows
    .filter((p) => p.assistantShownCount > 0 || p.viewCount > 0)
    .sort((a, b) => b.assistantShownCount - a.assistantShownCount || b.viewCount - a.viewCount)
    .slice(0, TOP_INTEREST)
  return [
    top.length
      ? '🔥 Apartamentos con más interés:'
      : '🔥 Ningún apartamento tiene interés registrado todavía.',
    ...top.map(
      (p, i) =>
        `${i + 1}. ${bold(p.title)} — ${plural(p.assistantShownCount, 'cliente', 'clientes')} por WhatsApp · ${plural(p.viewCount, 'visita', 'visitas')} a la ficha en el portal`,
    ),
    `Visitas a las fichas del portal (acumuladas desde que se publicaron; no las tengo por mes): ${views}`,
  ]
}

/** preguntó por algo que solo existe acumulado (conversión, visitas, interés). */
const ACCUMULATED = /conversi[oó]n|visitas?|portal|inter[eé]s/i

/** Conversión y visitas/interés acumulados (para rotularlos aparte en una consulta con periodo). */
async function accumulatedLines(ctx: ActionCtx): Promise<string[]> {
  const s = await getStats(ctx.scope)
  const conversion = leadLines(s.leads).find((l) => l.startsWith('• Conversión')) ?? ''
  return [conversion, ...(await interestLines(ctx))].filter(Boolean)
}

export const statsQuery: QueryDef = {
  kind: 'stats',
  level: 'query',
  description:
    'Estadísticas REALES (las del Dashboard). Sin period: clientes (total, nuevos en 30 días, por estado y origen, sin contactar, conversión), citas, escalaciones, apartamentos activos, los de más interés y visitas del portal («¿cómo vamos?», «conversión»). Con period (today, yesterday, this_week, last_week, this_month, last_month, last_7_days… o from/to): SOLO las cifras de ese periodo (clientes nuevos, mensajes, citas, escalaciones) para «¿cómo nos fue hoy / esta semana?». Nunca calcules cifras tú.',
  params: '{"period": null, "from": null, "to": null}',
  async run(ctx, params): Promise<QueryResult> {
    const period = resolvePeriod(ctx, params, 'activity')
    if (period === 'bad') {
      return {
        ok: false,
        reply: 'No entendí de qué fecha. ¿Hoy, ayer, esta semana?',
        code: 'validation',
      }
    }
    if (period) {
      // Lo acumulado solo si lo preguntaron, y rotulado como acumulado (nunca como del periodo).
      const extra = ACCUMULATED.test(ctx.asked ?? '') ? await accumulatedLines(ctx) : []
      return periodStats(ctx, period, extra)
    }
    const s = await getStats(ctx.scope)
    const a = s.appointments
    const e = s.escalations
    const p = s.properties
    const at = slotLabel(new Date(s.generatedAt), ctx.timezone)
    const text = [
      `📊 ${bold('Estadísticas')} (las mismas del Dashboard, ${at}):`,
      ...leadLines(s.leads),
      `📅 Citas: hoy ${a.today} · esta semana (lunes a domingo) ${a.thisWeek} · próximas ${a.upcoming} · por aprobar ${a.pendingApproval}`,
      `🚨 Escalaciones abiertas: ${e.open + e.inProgress} (en gestión ${e.inProgress}, críticas ${e.critical})`,
      `🏠 Apartamentos activos: ${p.active} de ${p.total} (venta ${p.forSale}, arriendo ${p.forRent})`,
      ...(await interestLines(ctx)),
    ].join('\n')
    return {
      ok: true,
      text,
      // Son cifras agregadas (sin datos personales): la IA las puede releer en el historial.
      log: text,
    }
  },
}
