import { maskPhone } from '@inmobiliaria/contracts'
import { type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { leads } from '../../../db/schema'
import { slotLabel } from '../../appointments/slot-time'
import { visibilityFor } from '../../inbox/visibility'
import { notTeamLead } from '../../leads/review-sql'
import { rangeBounds } from '../dates'
import { bold, waSafe } from '../format'
import { periodText, type ResolvedPeriod, resolvePeriod } from '../period'
import type { CopilotScope } from '../scope'
import type { ActionCtx, QueryDef, QueryResult } from './types'

/*
 * ACTIVIDAD DE MENSAJES de un periodo («¿qué mensajes llegaron hoy?», «¿alguien escribió
 * hoy?»): cuántos mensajes de CLIENTES llegaron, en cuántas conversaciones, cuántas siguen sin
 * respuesta y las últimas con nombre (o celular enmascarado), hora y un extracto del último mensaje
 * del cliente. Producción: «hoy ha llegado algún nuevo mensaje» se contestaba con 10
 * clientes de todas las fechas.
 * Lo mismo que se ve en la Bandeja del panel (`conversations:read`, la visibilidad del rol de
 * `inbox/visibility.ts`, RLS de la inmobiliaria): nunca grupos (la unión con `leads` los deja
 * fuera), nunca el copiloto (vive en `copilot_messages`), nunca chats eliminados, nunca una persona
 * del EQUIPO que le escribió a la línea (`notTeamLead`) y sin spam salvo que lo pidan.
 */

const DEFAULT_SHOWN = 5
const MAX_SHOWN = 10
const EXCERPT = 90

export interface InboundTotals {
  messages: number
  chats: number
  unanswered: number
}

/** Conversación de un CLIENTE (no grupo, no del equipo, no eliminada; sin spam salvo pedirlo). */
function clientChat(scope: CopilotScope, includeSpam: boolean): SQL {
  const conds: SQL[] = [sql`c.deleted_at is null`, notTeamLead]
  if (!includeSpam) {
    conds.push(sql`${leads.spamAt} is null`)
    conds.push(sql`not (c.bot_paused and coalesce(c.bot_paused_reason, '') = 'spam')`)
  }
  const visible = visibilityFor(scope)
  if (visible) conds.push(visible)
  return sql.join(conds, sql` and `)
}

/** Mensajes de clientes que ENTRARON en [since, until) (la tabla `leads` va con su nombre). */
const inboundIn = (scope: CopilotScope, since: Date, until: Date, includeSpam: boolean) => sql`
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  join public.leads leads on leads.id = c.lead_id
  where m.role = 'user'
    and m.created_at >= ${since.toISOString()}::timestamptz
    and m.created_at < ${until.toISOString()}::timestamptz
    and ${clientChat(scope, includeSpam)}`

/** Sin respuesta = lo último del chat es del cliente (ni el Empleado IA ni el equipo contestó). */
const PENDING = sql`(c.last_inbound_at is not null and (c.last_reply_at is null or c.last_reply_at < c.last_inbound_at))`

export async function inboundTotals(
  tx: Tx,
  scope: CopilotScope,
  b: { since: Date; until: Date },
  includeSpam = false,
): Promise<InboundTotals> {
  const [row] = await tx.execute<InboundTotals & Record<string, unknown>>(sql`
    select count(*)::int as messages, count(distinct c.id)::int as chats,
      count(distinct c.id) filter (where ${PENDING})::int as unanswered
    ${inboundIn(scope, b.since, b.until, includeSpam)}`)
  return {
    messages: Number(row?.messages ?? 0),
    chats: Number(row?.chats ?? 0),
    unanswered: Number(row?.unanswered ?? 0),
  }
}

interface LastRow extends Record<string, unknown> {
  name: string | null
  phone: string | null
  at: string | Date
  content: string | null
  media_type: string | null
  pending: boolean
}

const MEDIA: Record<string, string> = {
  image: '📷 foto',
  audio: '🎤 nota de voz',
  video: '🎬 video',
  document: '📄 documento',
}

/** Extracto de una línea (texto ajeno: neutralizado para WhatsApp y recortado). */
function excerpt(r: LastRow): string {
  const text = (r.content ?? '').replace(/\s+/g, ' ').trim()
  const media = r.media_type ? MEDIA[r.media_type] : undefined
  if (!text || /^\[.*\]$/.test(text)) return media ?? '(sin texto)'
  const cut = text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text
  return `«${waSafe(cut)}»`
}

async function lastChats(
  tx: Tx,
  scope: CopilotScope,
  b: { since: Date; until: Date },
  limit: number,
  includeSpam: boolean,
): Promise<LastRow[]> {
  return tx.execute<LastRow>(sql`
    select * from (
      select distinct on (c.id) leads.name as name, leads.phone as phone, m.created_at as at,
        m.content as content, m.media_type as media_type, ${PENDING} as pending
      ${inboundIn(scope, b.since, b.until, includeSpam)}
      order by c.id, m.created_at desc, m.id desc
    ) x order by at desc limit ${limit}`)
}

export function activityRange(ctx: ActionCtx, params: Record<string, unknown>) {
  const r = resolvePeriod(ctx, params, 'activity')
  // Sin periodo = hoy (lo dice el encabezado). «¿alguien escribió?» es de hoy.
  return r ?? resolvePeriod(ctx, { period: 'today' }, 'activity')
}

/** «10:32 a. m.» (hora local de la inmobiliaria). */
const timeLabel = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat('es-CO', { timeZone, hour: 'numeric', minute: '2-digit' }).format(at)

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Encabezado vacío: una línea, sin rellenar con datos de otros días. */
function emptyText(r: ResolvedPeriod, tz: string): string {
  if (r.named === 'today') return 'Hoy no ha llegado ningún mensaje nuevo de clientes.'
  return `No llegó ningún mensaje de clientes ${periodText(r, tz)}.`
}

export const inboxActivityQuery: QueryDef = {
  kind: 'inbox_activity',
  level: 'query',
  description:
    'Mensajes que llegaron de CLIENTES (Bandeja) en un periodo: cuántos, en cuántas conversaciones, cuántas siguen sin respuesta y las últimas con hora y extracto. Para «¿qué mensajes llegaron hoy?», «¿alguien escribió hoy?», «¿quién escribió ayer?». period: today, yesterday, this_week, last_week, this_month, last_7_days… (o from/to). Nunca grupos ni el equipo. include_spam solo si piden el spam.',
  params: '{"period": "today", "from": null, "to": null, "limit": 5, "include_spam": false}',
  async run(ctx, params): Promise<QueryResult> {
    const r = activityRange(ctx, params)
    if (r === 'bad' || !r) {
      return {
        ok: false,
        reply: 'No entendí de qué fecha. ¿Hoy, ayer, esta semana?',
        code: 'validation',
      }
    }
    const includeSpam = params.include_spam === true
    const n = typeof params.limit === 'number' ? params.limit : DEFAULT_SHOWN
    const limit = Math.min(MAX_SHOWN, Math.max(1, Math.trunc(n)))
    const b = rangeBounds(r, ctx.timezone)
    const { totals, last } = await ctx.scope.db.read(async (tx) => ({
      totals: await inboundTotals(tx, ctx.scope, b, includeSpam),
      last: await lastChats(tx, ctx.scope, b, limit, includeSpam),
    }))
    const when = periodText(r, ctx.timezone)
    if (!totals.messages) {
      const text = emptyText(r, ctx.timezone)
      return { ok: true, text, log: text }
    }
    const oneDay = r.from === r.to
    const hour = (at: Date) => (oneDay ? timeLabel(at, ctx.timezone) : slotLabel(at, ctx.timezone))
    const lines = last.map((x) => {
      const who = x.name?.trim()
        ? bold(x.name.trim())
        : x.phone
          ? maskPhone(x.phone)
          : 'Número oculto'
      return `• ${who} · ${hour(new Date(x.at))} · ${excerpt(x)}${x.pending ? ' · ⏳ sin respuesta' : ''}`
    })
    const summary = [
      `💬 ${bold(`Mensajes de clientes ${when}`)}:`,
      `• ${totals.messages} ${totals.messages === 1 ? 'mensaje' : 'mensajes'} en ${totals.chats} ${totals.chats === 1 ? 'conversación' : 'conversaciones'}`,
      `• Sin respuesta todavía: ${totals.unanswered}`,
    ]
    const more =
      totals.chats > last.length ? `\n(y ${totals.chats - last.length} más en la Bandeja)` : ''
    const text = [
      summary.join('\n'),
      [`${cap(last.length === 1 ? 'la última' : `las últimas ${last.length}`)}:`, ...lines].join(
        '\n',
      ) + more,
    ].join('\n\n')
    return {
      ok: true,
      text,
      // Auditoría 2 (H-INY): nombres y extractos los escriben terceros: a la bitácora, solo cifras.
      log: `(Le mostré la actividad de mensajes ${when}: ${totals.messages} mensaje(s) en ${totals.chats} conversación(es), ${totals.unanswered} sin respuesta.)`,
    }
  },
}
