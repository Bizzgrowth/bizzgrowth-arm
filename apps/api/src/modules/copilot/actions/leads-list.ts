import {
  LEAD_STATUS_LABELS,
  LEAD_STATUSES,
  type LeadListItem,
  type LeadStatus,
  leadBoardQuerySchema,
} from '@inmobiliaria/contracts'
import { slotLabel } from '../../appointments/slot-time'
import { getBoard } from '../../leads/service'
import { rangeBounds } from '../dates'
import { bold } from '../format'
import { periodText, type ResolvedPeriod, resolvePeriod } from '../period'
import { advisorOf } from './lookup'
import type { ActionCtx, QueryDef, QueryResult } from './types'

/*
 * (P14) — «¿qué clientes tenemos y en qué estado van?»: el MISMO tablero de Leads del panel
 * (`getBoard`: totales por estado + los más recientes de cada columna, con la RLS y las reglas del
 * rol con que actúa la persona). Estados en español; sin teléfonos ni referencias internas.
 * cuenta lo MISMO que las estadísticas (`counted`: verificados, sin spam y nunca una persona
 * del equipo que le escribió a la línea; producción: «a nosotros nos contó como clientes») y, con
 * `period`, solo los clientes NUEVOS de ese periodo (por fecha de creación), dicho en el
 * encabezado («Clientes nuevos hoy: 3»). Sin periodo, el resumen por estado de siempre.
 */

const MAX_LINES = 15
const PER_COLUMN = 15
/** clientes por estado que se nombran en el resumen general (el resto, «y N más»). */
const PER_STATUS = 5

/*
 * (): «¿en qué estado va cada uno?» salía ordenado solo por último contacto y,
 * con muchos leads nuevos sin calificar, los que están NEGOCIANDO o INTERESADOS (los que el equipo
 * necesita ver) quedaban fuera de los 15. Ahora, sin filtro de estado, va POR ESTADO y del más
 * avanzado al menos (negociando → interesado → calificado → contactado → nuevo → ganado → perdido),
 * hasta 5 por estado (los más recientes) y 15 en total, con «y N más» en cada estado.
 */
const STAGE_ORDER: LeadStatus[] = [
  'negotiating',
  'interested',
  'qualified',
  'contacted',
  'new',
  'won',
  'lost',
]

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()

/** «Interesado», «interesados», «negociación», «interested» → clave del estado (o null). */
export function leadStatusKey(v: unknown): LeadStatus | null {
  if (typeof v !== 'string' || !v.trim()) return null
  const f = fold(v)
  const key = LEAD_STATUSES.find((k) => k === f)
  if (key) return key
  for (const [k, label] of Object.entries(LEAD_STATUS_LABELS) as [LeadStatus, string][]) {
    const l = fold(label)
    if (f === l || f.startsWith(l.slice(0, 6))) return k
  }
  return null
}

const line = (l: LeadListItem, tz: string, withStatus = true) =>
  [
    `• ${bold(l.name ?? 'Sin nombre')}`,
    ...(withStatus ? [LEAD_STATUS_LABELS[l.status] ?? l.status] : []),
    l.assignedUser ? `con ${l.assignedUser.fullName}` : 'sin asesor',
    l.lastContactAt
      ? `último contacto: ${slotLabel(new Date(l.lastContactAt), tz)}`
      : 'sin contacto',
  ].join(' · ')

/** clientes NUEVOS del periodo (solo esos: nunca se rellena con los de otros días). */
function newLeads(
  ctx: ActionCtx,
  r: ResolvedPeriod,
  columns: { total: number; items: LeadListItem[] }[],
  total: number,
  filter: string,
): QueryResult {
  const when = periodText(r, ctx.timezone)
  if (!total) {
    const text =
      r.named === 'today'
        ? `Hoy no ha llegado ningún cliente nuevo${filter}.`
        : `No llegaron clientes nuevos${filter} ${when}.`
    return { ok: true, text, log: text }
  }
  const items = columns
    .flatMap((c) => c.items)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, MAX_LINES)
  const lines = items.map(
    (l) =>
      `• ${bold(l.name ?? 'Sin nombre')} · ${LEAD_STATUS_LABELS[l.status] ?? l.status} · ${l.assignedUser ? `con ${l.assignedUser.fullName}` : 'sin asesor'} · llegó: ${slotLabel(new Date(l.createdAt), ctx.timezone)}`,
  )
  const more = total > items.length ? [`(y ${total - items.length} más: míralos en Leads)`] : []
  return {
    ok: true,
    text: [`👥 ${bold(`Clientes nuevos ${when}`)}${filter}: ${total}`, ...lines, ...more].join(
      '\n',
    ),
    // Auditoría 2 (H-INY): los nombres los escriben terceros: a la bitácora solo el conteo.
    log: `(Le mostré los clientes nuevos ${when}${filter}: ${total}.)`,
  }
}

export const listLeadsQuery: QueryDef = {
  kind: 'list_leads',
  level: 'query',
  description:
    'CLIENTES (leads) con su estado, asesor y último contacto + total por estado (tablero de Leads). Filtros: status (clave o nombre: nuevo, interesado, negociando…), advisor (U1…) y period para los clientes NUEVOS de un periodo (today, yesterday, this_week, last_week, this_month, last_7_days… o from/to). Para «¿qué clientes tenemos?», «¿quiénes negocian?», «¿cuántos clientes nuevos hoy?».',
  params: '{"status": null, "advisor": null, "period": null, "from": null, "to": null}',
  async run(ctx, params): Promise<QueryResult> {
    const status = leadStatusKey(params.status)
    if (params.status && !status) {
      return {
        ok: false,
        reply: `¿Qué estado? Puede ser: ${Object.values(LEAD_STATUS_LABELS).join(', ')}.`,
        code: 'validation',
      }
    }
    const advisor = advisorOf(ctx, params.advisor)
    if (advisor === false) {
      return { ok: false, reply: '¿Quién del equipo? No lo encontré.', code: 'not_found' }
    }
    const period = resolvePeriod(ctx, params, 'activity')
    if (period === 'bad') {
      return {
        ok: false,
        reply: 'No entendí de qué fecha. ¿Hoy, ayer, esta semana?',
        code: 'validation',
      }
    }
    const b = period ? rangeBounds(period, ctx.timezone) : null
    const board = await getBoard(
      ctx.scope,
      leadBoardQuerySchema.parse({
        perColumn: PER_COLUMN,
        ...(status ? { status: status } : {}),
        ...(advisor ? { assignedTo: advisor.id } : {}),
      }),
      {
        counted: true,
        ...(b
          ? {
              createdFrom: b.since.toISOString(),
              createdTo: new Date(b.until.getTime() - 1).toISOString(),
            }
          : {}),
      },
    )
    const columns = board.columns.filter((c) => !status || c.status === status)
    const total = columns.reduce((acc, c) => acc + c.total, 0)
    const what = status ? ` en «${LEAD_STATUS_LABELS[status]}»` : ''
    const whose = advisor ? ` de ${advisor.name}` : ''
    if (period) return newLeads(ctx, period, columns, total, what + whose)
    if (!total) return { ok: true, text: `No hay clientes${what}${whose}.` }
    const byStatus = columns
      .filter((c) => c.total > 0)
      .map((c) => `${LEAD_STATUS_LABELS[c.status]} ${c.total}`)
      .join(' · ')
    const recent = (a: LeadListItem, b: LeadListItem) =>
      (b.lastContactAt ?? '').localeCompare(a.lastContactAt ?? '')
    const lines: string[] = []
    let shown = 0
    if (status) {
      const items = columns
        .flatMap((c) => c.items)
        .sort(recent)
        .slice(0, MAX_LINES)
      shown = items.length
      lines.push(...items.map((l) => line(l, ctx.timezone)))
      if (total > shown) lines.push(`(y ${total - shown} más: míralos en Leads de la plataforma)`)
    } else {
      for (const key of STAGE_ORDER) {
        const col = columns.find((c) => c.status === key)
        if (!col?.total || shown >= MAX_LINES) continue
        const items = [...col.items].sort(recent).slice(0, Math.min(PER_STATUS, MAX_LINES - shown))
        shown += items.length
        lines.push(`*${LEAD_STATUS_LABELS[key]}*`)
        lines.push(...items.map((l) => line(l, ctx.timezone, false)))
        if (col.total > items.length) lines.push(`  (y ${col.total - items.length} más)`)
      }
      if (shown < total) lines.push('Todos están en Leads de la plataforma.')
    }
    const text = [
      `👥 Clientes${what}${whose}: ${total}${status ? '' : ` — ${byStatus}`}`,
      ...lines,
    ].join('\n')
    return {
      ok: true,
      text,
      // Auditoría 2 (H-INY): los nombres los escriben terceros: a la bitácora solo el resumen.
      log: `(Le mostré ${shown} cliente(s)${what}${whose}; por estado: ${byStatus}.)`,
    }
  },
}
