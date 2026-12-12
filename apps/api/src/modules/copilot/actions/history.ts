import {
  COPILOT_PROPERTY_FIELDS,
  type CopilotPropertyField,
  maskPhone,
} from '@inmobiliaria/contracts'
import { and, desc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm'
import {
  auditLog,
  copilotActions,
  copilotMessages,
  leads,
  owners,
  properties,
  users,
} from '../../../db/schema'
import { addDaysYmd, localSlot, zonedDate } from '../../appointments/slot-time'
import { spanLabel } from '../dates'
import { NO_DIRECT, SENT_DIRECT, sendDirect } from '../direct'
import { bold, formatValue, waSafe } from '../format'
import { resolvePeriod } from '../period'
import type { ActionCtx, QueryDef, QueryResult } from './types'

/*
 * HISTORIAL (consulta, sin SÍ): «¿qué cambios le hicimos al 101 esta semana?», «¿quién
 * cambió el precio del 406?», «¿qué hice ayer por WhatsApp?». SOLO LECTURA: el historial es un
 * registro de auditoría (0486: nadie lo modifica ni lo borra).
 *   - `audit_log` (cambios de apartamentos, citas, clientes y, con nivel de cambios, propietarios;
 *     del panel o del copiloto), leído con la RLS de la inmobiliaria: como en el panel, solo quien
 *     actúa con un rol que ve la auditoría (`audit:read`, administrador).
 *   - `copilot_actions` resueltas: con `audit:read`, las canceladas o vencidas de la inmobiliaria
 *     (las aplicadas ya están en `audit_log`); sin él, SOLO las propias (aplicadas o canceladas).
 *   - «lo que hice» (`mine`): además, sus pedidos por WhatsApp (`copilot_messages` de ESA persona).
 * Respuesta corta: fecha y hora local, qué, antes → después, quién y por dónde (panel/WhatsApp).
 */

const MAX_LINES = 15
const MAX_RANGE_DAYS = 92
const YMD = /^\d{4}-\d{2}-\d{2}$/
const ENTITY_LABEL: Record<string, string> = {
  property: 'Apartamento',
  appointment: 'Cita',
  lead: 'Cliente',
  owner: 'Propietario',
}
const VERB: Record<string, string> = {
  created: 'creó',
  updated: 'cambió',
  deleted: 'eliminó',
  archived: 'archivó',
  restored: 'restauró',
}
const SKIP_KEYS = new Set(['via', 'viaWhatsapp', 'copilotMemberId', 'viaApiKey', 'assistantMedia'])

/** `masked`: la línea para un GRUPO (sin datos personales de propietarios, Ley 1581). */
type Entry = { at: Date; line: string; masked?: string; personal?: boolean }

const when = (d: Date, tz: string) =>
  d.toLocaleString('es-CO', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })

function range(ctx: ActionCtx, p: Record<string, unknown>) {
  const today = localSlot(ctx.now, ctx.timezone).ymd
  // también un periodo con nombre («ayer», «esta semana»), con el cálculo único.
  const named = p.period ? resolvePeriod(ctx, { period: p.period }, 'activity') : null
  const fixed = named && named !== 'bad' ? named : null
  const to = fixed?.to ?? (typeof p.date_to === 'string' && YMD.test(p.date_to) ? p.date_to : today)
  let from =
    fixed?.from ??
    (typeof p.date_from === 'string' && YMD.test(p.date_from) ? p.date_from : addDaysYmd(to, -6))
  if (from > to) from = to
  if (addDaysYmd(from, MAX_RANGE_DAYS) < to) from = addDaysYmd(to, -MAX_RANGE_DAYS)
  return {
    from,
    to,
    since: zonedDate(from, 0, ctx.timezone),
    until: zonedDate(addDaysYmd(to, 1), 0, ctx.timezone),
  }
}

const EMAIL = /([^\s@])[^\s@]*@([^\s@]+)/g
/** `carlos.privado@correo.test` → `c•••@correo.test` (en un grupo). */
const maskEmails = (s: string) => s.replace(EMAIL, '$1•••@$2')

const show = (v: unknown) => {
  if (v === null || v === undefined || v === '') return '(vacío)'
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return waSafe(s.length > 60 ? `${s.slice(0, 60)}…` : s)
}

/** «Campo: antes → después» de un diff de auditoría (`{campo: {from, to}}`). */
function changes(entity: string, diff: Record<string, unknown> | null): string[] {
  return Object.entries(diff ?? {})
    .filter(([k, v]) => !SKIP_KEYS.has(k) && v && typeof v === 'object' && 'to' in v)
    .slice(0, 4)
    .map(([k, v]) => {
      const { from, to } = v as { from: unknown; to: unknown }
      if (/phone|celular/i.test(k)) {
        return `${k}: ${from ? maskPhone(String(from)) : '(vacío)'} → ${to ? maskPhone(String(to)) : '(vacío)'}`
      }
      if (entity === 'property' && k in COPILOT_PROPERTY_FIELDS) {
        const label = COPILOT_PROPERTY_FIELDS[k as CopilotPropertyField]
        return `${label}: ${formatValue(k, from)} → ${formatValue(k, to)}`
      }
      return `${k}: ${show(from)} → ${show(to)}`
    })
}

async function auditEntries(
  ctx: ActionCtx,
  r: ReturnType<typeof range>,
  f: { entity: string | null; entityId: string | null; mine: boolean },
): Promise<Entry[]> {
  const entities = ['property', 'appointment', 'lead', ...(ctx.member.canEdit ? ['owner'] : [])]
  if (f.entity && !entities.includes(f.entity)) return []
  return ctx.scope.db.read(async (tx) => {
    const rows = await tx
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.tenantId, ctx.scope.auth.tenant.id),
          inArray(auditLog.entity, f.entity ? [f.entity] : entities),
          gte(auditLog.createdAt, r.since),
          lt(auditLog.createdAt, r.until),
          ...(f.entityId ? [eq(auditLog.entityId, f.entityId)] : []),
          ...(f.mine ? [sql`${auditLog.diff} ->> 'copilotMemberId' = ${ctx.member.id}`] : []),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(MAX_LINES)
    const ids = (e: string) =>
      rows.filter((x) => x.entity === e && x.entityId).map((x) => String(x.entityId))
    const names = new Map<string, string>()
    const actorIds = [...new Set(rows.map((x) => x.actorUserId).filter((x): x is string => !!x))]
    if (ids('property').length) {
      for (const p of await tx
        .select({ id: properties.id, title: properties.title, code: properties.propertyCode })
        .from(properties)
        .where(inArray(properties.id, ids('property')))) {
        names.set(p.id, `${p.title}${p.code ? ` (${p.code})` : ''}`)
      }
    }
    if (ids('lead').length) {
      for (const l of await tx
        .select({ id: leads.id, name: leads.name })
        .from(leads)
        .where(inArray(leads.id, ids('lead')))) {
        names.set(l.id, l.name ?? 'sin nombre')
      }
    }
    if (ids('owner').length && ctx.member.canEdit) {
      for (const o of await tx
        .select({ id: owners.id, name: owners.name })
        .from(owners)
        .where(inArray(owners.id, ids('owner')))) {
        names.set(o.id, o.name)
      }
    }
    const people = new Map<string, string>()
    if (actorIds.length) {
      for (const u of await tx
        .select({ id: users.id, name: users.fullName })
        .from(users)
        .where(inArray(users.id, actorIds))) {
        people.set(u.id, u.name)
      }
    }
    return rows.map((x) => {
      const diff = (x.diff ?? null) as Record<string, unknown> | null
      const byWhatsapp = diff?.via === 'whatsapp_copilot'
      const who = byWhatsapp
        ? String(diff?.viaWhatsapp ?? 'desde WhatsApp')
            .replace(/^desde WhatsApp por /, '')
            .replace(/\s*\(.*\)$/, '')
        : x.actorUserId
          ? (people.get(x.actorUserId) ?? 'alguien del equipo')
          : 'el sistema'
      const label = ENTITY_LABEL[x.entity] ?? x.entity
      const name = names.get(String(x.entityId))
      // (P18): «Apartamento *Apartamento 305…*» → sin repetir el tipo si el título ya lo trae.
      const repeated = name?.toLowerCase().startsWith(label.toLowerCase())
      const what = name ? (repeated ? bold(name) : `${label} ${bold(name)}`) : label
      const verb = VERB[x.action.split('.').pop() ?? ''] ?? x.action
      const detail = changes(x.entity, diff)
      const head = `• ${when(x.createdAt, ctx.timezone)} · ${waSafe(who)} ${verb} ${what}`
      const via = `(${byWhatsapp ? 'por WhatsApp' : 'en el panel'})`
      const line = `${head}${detail.length ? `: ${detail.join(' · ')}` : ''} ${via}`
      // En un grupo: de un propietario solo QUÉ datos cambiaron (nunca los valores); el resto, con
      // los correos enmascarados.
      const personal = x.entity === 'owner'
      const fields = Object.keys(diff ?? {}).filter((k) => !SKIP_KEYS.has(k))
      const masked = personal
        ? `${head}${fields.length ? `: cambió ${fields.slice(0, 4).join(', ')}` : ''} ${via}`
        : maskEmails(line)
      return { at: x.createdAt, line, masked, personal }
    })
  })
}

const OWNER_KINDS = new Set(['set_owner', 'edit_owner'])

async function proposalEntries(
  ctx: ActionCtx,
  r: ReturnType<typeof range>,
  full: boolean,
): Promise<Entry[]> {
  const tenantId = ctx.scope.auth.tenant.id
  const where = and(
    eq(copilotActions.tenantId, tenantId),
    ne(copilotActions.status, 'pending'),
    gte(copilotActions.createdAt, r.since),
    lt(copilotActions.createdAt, r.until),
    // Con auditoría: lo aplicado ya está arriba; aquí lo que NO se hizo. Sin ella: lo propio.
    ...(full
      ? [inArray(copilotActions.status, ['cancelled', 'expired', 'failed'])]
      : [eq(copilotActions.memberId, ctx.member.id)]),
    // Auditoría 2 (H-1581): en un grupo no aparecen propuestas de otras personas ni de chats
    // directos: solo las de quien pregunta, hechas en ese mismo grupo.
    ...(ctx.chat.group
      ? [eq(copilotActions.memberId, ctx.member.id), eq(copilotActions.chat, ctx.chat.chat)]
      : []),
  )
  // Con auditoría (administrador) se lee con su RLS; sin ella, solo las filas propias (sistema,
  // filtrado por inmobiliaria y persona).
  const rows = full
    ? await ctx.scope.db.read((tx) =>
        tx
          .select()
          .from(copilotActions)
          .where(where)
          .orderBy(desc(copilotActions.createdAt))
          .limit(MAX_LINES),
      )
    : await ctx.deps.data.withSystem(
        (tx) =>
          tx
            .select()
            .from(copilotActions)
            .where(where)
            .orderBy(desc(copilotActions.createdAt))
            .limit(MAX_LINES),
        { readOnly: true },
      )
  const STATUS: Record<string, string> = {
    applied: '✅ aplicada',
    cancelled: '✖️ cancelada',
    expired: '⌛ vencida',
    failed: '⚠️ con fallas',
  }
  return (
    rows
      .filter((a) => ctx.member.canEdit || !OWNER_KINDS.has(a.kind))
      // las reemplazadas son `superseded` (las anteriores quedaron `cancelled` + «reemplazada»).
      .filter((a) => a.status !== 'superseded' && !(a.result ?? '').startsWith('reemplazada'))
      .map((a) => {
        const first = String((a.payload as { summary?: string }).summary ?? '').split('\n')[0] ?? ''
        return {
          at: a.createdAt,
          line: `• ${when(a.createdAt, ctx.timezone)} · propuesta por WhatsApp ${STATUS[a.status] ?? a.status}: ${first.slice(0, 120)}`,
        }
      })
  )
}

async function myRequests(ctx: ActionCtx, r: ReturnType<typeof range>): Promise<Entry[]> {
  const rows = await ctx.deps.data.withSystem(
    (tx) =>
      tx
        .select({ at: copilotMessages.createdAt, text: copilotMessages.text })
        .from(copilotMessages)
        .where(
          and(
            eq(copilotMessages.tenantId, ctx.scope.auth.tenant.id),
            eq(copilotMessages.memberId, ctx.member.id),
            eq(copilotMessages.direction, 'in'),
            ...(ctx.chat.group ? [eq(copilotMessages.chat, ctx.chat.chat)] : []),
            eq(copilotMessages.status, 'handled'),
            gte(copilotMessages.createdAt, r.since),
            lt(copilotMessages.createdAt, r.until),
          ),
        )
        .orderBy(desc(copilotMessages.createdAt))
        .limit(5),
    { readOnly: true },
  )
  return rows.map((m) => ({
    at: m.at,
    line: `• ${when(m.at, ctx.timezone)} · pediste: «${waSafe((m.text ?? '').slice(0, 80))}»`,
  }))
}

export const changeHistoryQuery: QueryDef = {
  kind: 'change_history',
  level: 'query',
  description:
    'Consultar el HISTORIAL de cambios (solo lectura; nunca se modifica ni se borra): quién cambió qué y cuándo, por el panel o por WhatsApp. Filtros opcionales: apartamento (P1…), cliente (L1…), propietario (O1…), periodo con nombre en period (today, yesterday, this_week, last_week…) o rango date_from/date_to (AAAA-MM-DD; por defecto los últimos 7 días) y mine=true para «lo que hice yo por WhatsApp».',
  params: 'property?, lead?, owner?, period?, date_from?, date_to?, mine?',
  async run(ctx, params): Promise<QueryResult> {
    const r = range(ctx, params)
    const mine = params.mine === true
    if (params.owner && !ctx.member.canEdit) {
      return {
        ok: false,
        reply:
          'El historial de propietarios muestra datos personales: solo lo ve quien tiene el nivel «Consultar y hacer cambios».',
        code: 'permission',
      }
    }
    const key = (v: unknown) => (typeof v === 'string' ? v : '')
    const filter: { entity: string | null; entityId: string | null } = params.property
      ? { entity: 'property', entityId: ctx.refs.P.get(key(params.property)) ?? null }
      : params.lead
        ? { entity: 'lead', entityId: ctx.refs.L.get(key(params.lead))?.leadId ?? null }
        : params.owner
          ? { entity: 'owner', entityId: ctx.refs.O.get(key(params.owner))?.id ?? null }
          : { entity: null, entityId: null }
    if (filter.entity && !filter.entityId) {
      return { ok: false, reply: '¿De cuál? No lo encontré.', code: 'not_found' }
    }
    const full = ctx.scope.can('audit:read')
    const entries = [
      ...(full ? await auditEntries(ctx, r, { ...filter, mine }) : []),
      ...(filter.entity ? [] : await proposalEntries(ctx, r, full)),
      ...(mine ? await myRequests(ctx, r) : []),
    ]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .slice(0, MAX_LINES)
    // (P18): fechas como las dice una persona, nunca AAAA-MM-DD.
    const span = spanLabel(r.from, r.to, ctx.timezone)
    const scopeNote = full
      ? []
      : [
          '(Solo veo lo que tú hiciste por aquí: el historial completo lo ve quien tiene acceso a la auditoría en la plataforma.)',
        ]
    if (!entries.length) {
      return { ok: true, text: [`🕘 No encontré cambios ${span}.`, ...scopeNote].join('\n') }
    }
    const title = `🕘 Historial ${span} (hora local):`
    const log = `(Le mostré el historial de cambios ${span}: ${entries.length} línea(s).)`
    const fullText = [title, ...entries.map((e) => e.line), ...scopeNote].join('\n')
    if (!ctx.chat.group) return { ok: true, text: fullText, log }
    // Auditoría 2 (H-1581): en un grupo, nada de datos personales de propietarios; el detalle, por
    // chat directo a quien lo pidió (solo con nivel de cambios: si no, ni siquiera los ve).
    const masked = [title, ...entries.map((e) => e.masked ?? e.line), ...scopeNote]
    if (entries.some((e) => e.personal) && ctx.member.canEdit) {
      masked.push((await sendDirect(ctx, fullText, log)) ? SENT_DIRECT : NO_DIRECT)
    }
    return {
      ok: true,
      text: masked.join('\n'),
      log,
    }
  },
}
