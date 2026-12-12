import { maskPhone } from '@inmobiliaria/contracts'
import { and, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm'
import { matchesSearch, searchColumn } from '../../../db/ops/text-search'
import { appointments, conversations, leads } from '../../../db/schema'
import { localSlot, slotLabel, zonedDate } from '../../appointments/slot-time'
import { OPEN_APPOINTMENT_STATUSES } from '../context'
import type { ActionCtx, Prepared, PreparedChoice } from './types'
import { refuse, str } from './types'

/*
 * de lo que dijo la persona (referencias L1/A1/P1/U1 del contexto o un nombre/celular) a ids,
 * SIEMPRE en el servidor y con la RLS de la inmobiliaria. Nunca se acepta un id crudo de la IA: los
 * `*_id` solo los pone el servidor al elegir una opción por número (confirm.ts `resolveChoice`), y
 * aun así se vuelven a leer con la RLS (otra inmobiliaria = «no lo encontré»).
 */

const MAX_OPTIONS = 8
const RECENT_BACK_MS = 14 * 86_400_000
const RECENT_AHEAD_MS = 12 * 3_600_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface LeadHit {
  id: string
  name: string | null
  phone: string | null
}

export type Found<T> = { ok: true; value: T } | { ok: false; prepared: Prepared }

const label = (l: LeadHit) =>
  `${l.name ?? 'Sin nombre'}${l.phone ? ` (${maskPhone(l.phone)})` : ''}`

async function leadById(ctx: ActionCtx, id: string): Promise<LeadHit | null> {
  const [row] = await ctx.scope.db.read((tx) =>
    tx
      .select({ id: leads.id, name: leads.name, phone: leads.phone })
      .from(leads)
      .where(eq(leads.id, id)),
  )
  return row ?? null
}

/** Clientes de ESTA inmobiliaria que coinciden con un nombre o celular (RLS). */
export async function searchLeads(ctx: ActionCtx, text: string): Promise<LeadHit[]> {
  if (text.trim().length < 2) return []
  return ctx.scope.db.read((tx) =>
    tx
      .select({ id: leads.id, name: leads.name, phone: leads.phone })
      .from(leads)
      .where(matchesSearch([searchColumn(leads)], text, { digits: true }))
      .orderBy(desc(leads.lastContactAt))
      .limit(MAX_OPTIONS + 1),
  )
}

/**
 * El cliente del pedido: `lead_id` (opción elegida en el hilo) → referencia L1… → búsqueda por
 * `lead_name`/`lead_phone`. Varios → lista numerada para elegir (`choice`).
 */
export async function findLead(
  ctx: ActionCtx,
  action: string,
  params: Record<string, unknown>,
): Promise<Found<LeadHit>> {
  if (typeof params.lead_id === 'string' && UUID.test(params.lead_id)) {
    const hit = await leadById(ctx, params.lead_id)
    if (hit) return { ok: true, value: hit }
  }
  const ref = typeof params.lead === 'string' ? ctx.refs.L.get(params.lead) : undefined
  if (ref) {
    const hit = await leadById(ctx, ref.leadId)
    if (hit) return { ok: true, value: hit }
  }
  const text = str(params.lead_name, 120) || str(params.lead_phone, 40)
  const hits = text ? await searchLeads(ctx, text) : []
  if (hits.length === 1 && hits[0]) return { ok: true, value: hits[0] }
  if (!hits.length) {
    return {
      ok: false,
      prepared: refuse(
        text
          ? `No encontré a ${text} entre tus clientes. ¿Me das su nombre completo o su celular?`
          : '¿De cuál cliente me hablas? No lo encontré.',
        'not_found',
      ),
    }
  }
  return { ok: false, prepared: choose(action, params, 'lead_id', 'clientes', hits, label) }
}

export function choose<T extends { id: string }>(
  action: string,
  params: Record<string, unknown>,
  param: string,
  what: string,
  hits: T[],
  labelOf: (h: T) => string,
): Prepared {
  const list = hits.slice(0, MAX_OPTIONS)
  const more = hits.length > MAX_OPTIONS
  const choice: PreparedChoice = {
    action,
    params,
    options: list.map((h) => ({ id: h.id, label: labelOf(h) })),
    param,
  }
  return {
    ok: false,
    code: 'validation',
    reply: [
      `Hay ${more ? `más de ${MAX_OPTIONS}` : list.length} ${what} que coinciden${more ? ' (dime algo más para acotar)' : ''}:`,
      ...list.map((h, i) => `${i + 1}) ${labelOf(h)}`),
      '¿Cuál? Respóndeme con el número.',
    ].join('\n'),
    choice,
  }
}

export interface ApptHit {
  id: string
  leadId: string
  scheduledAt: Date
  status: string
}

/**
 * La cita del pedido: `appointment_id` (opción elegida) → referencia A1… → las citas ABIERTAS
 * próximas del cliente (y del apartamento, si lo dijo). Varias → lista numerada para elegir.
 */
export async function findAppointment(
  ctx: ActionCtx,
  action: string,
  params: Record<string, unknown>,
  /**
   * `recent` = las abiertas que YA PASARON o son de hoy (14 días atrás → 12 h adelante, la más
   * reciente primero), para marcarlas realizadas o «no asistió». Por defecto, las próximas.
   */
  opts: { recent?: boolean } = {},
): Promise<Found<ApptHit>> {
  const byId = async (id: string) => {
    const [row] = await ctx.scope.db.read((tx) =>
      tx
        .select({
          id: appointments.id,
          leadId: appointments.leadId,
          scheduledAt: appointments.scheduledAt,
          status: appointments.status,
        })
        .from(appointments)
        .where(eq(appointments.id, id)),
    )
    return row ?? null
  }
  if (typeof params.appointment_id === 'string' && UUID.test(params.appointment_id)) {
    const hit = await byId(params.appointment_id)
    if (hit) return { ok: true, value: hit }
  }
  const ref = typeof params.appointment === 'string' ? ctx.refs.A.get(params.appointment) : null
  if (ref) {
    const hit = await byId(ref)
    if (hit) return { ok: true, value: hit }
  }
  if (!params.lead && !params.lead_name && !params.lead_phone && !params.lead_id) {
    return { ok: false, prepared: refuse('¿Cuál cita? No la encontré.', 'not_found') }
  }
  const lead = await findLead(ctx, action, params)
  if (!lead.ok) return lead
  const propertyId = typeof params.property === 'string' ? ctx.refs.P.get(params.property) : null
  const rows = await ctx.scope.db.read((tx) =>
    tx
      .select({
        id: appointments.id,
        leadId: appointments.leadId,
        scheduledAt: appointments.scheduledAt,
        status: appointments.status,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.leadId, lead.value.id),
          inArray(appointments.status, [...OPEN_APPOINTMENT_STATUSES]),
          ...(opts.recent
            ? [
                gte(appointments.scheduledAt, new Date(ctx.now.getTime() - RECENT_BACK_MS)),
                lte(appointments.scheduledAt, new Date(ctx.now.getTime() + RECENT_AHEAD_MS)),
              ]
            : [gte(appointments.scheduledAt, ctx.now)]),
          ...(propertyId ? [eq(appointments.propertyId, propertyId)] : []),
        ),
      )
      .orderBy(opts.recent ? desc(appointments.scheduledAt) : asc(appointments.scheduledAt))
      .limit(MAX_OPTIONS + 1),
  )
  if (rows.length === 1 && rows[0]) return { ok: true, value: rows[0] }
  if (!rows.length) {
    return {
      ok: false,
      prepared: refuse(
        opts.recent
          ? `${lead.value.name ?? 'Ese cliente'} no tiene citas abiertas de los últimos 14 días.`
          : `${lead.value.name ?? 'Ese cliente'} no tiene citas abiertas próximas.`,
        'not_found',
      ),
    }
  }
  const withLead = { ...params, lead_id: lead.value.id }
  return {
    ok: false,
    prepared: choose(action, withLead, 'appointment_id', 'citas', rows, (r) =>
      slotLabel(r.scheduledAt, ctx.timezone),
    ),
  }
}

/** Chat (conversación) vigente de un cliente, para los textos y acciones que lo necesitan. */
export async function conversationOf(ctx: ActionCtx, leadId: string): Promise<string | null> {
  const [row] = await ctx.scope.db.read((tx) =>
    tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.leadId, leadId), isNull(conversations.deletedAt)))
      .orderBy(desc(conversations.updatedAt))
      .limit(1),
  )
  return row?.id ?? null
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/
const HM = /^(\d{1,2}):(\d{2})$/

/**
 * Fecha y hora LOCALES de la inmobiliaria (`date` AAAA-MM-DD y `time` HH:MM, zona del tenant,
 * America/Bogota por defecto) → instante. Falta la hora o el día → se pregunta (no se adivina).
 */
export function parseWhen(ctx: ActionCtx, date: unknown, time: unknown): Found<Date> {
  const d = typeof date === 'string' ? date.trim() : ''
  const t = typeof time === 'string' ? time.trim() : ''
  if (!d) return { ok: false, prepared: refuse('¿Para qué día? Dime la fecha.') }
  if (!t) return { ok: false, prepared: refuse('¿A qué hora? Dime la hora (p. ej. 3:00 p. m.).') }
  const hm = HM.exec(t)
  const h = Number(hm?.[1])
  const m = Number(hm?.[2])
  if (!YMD.test(d) || !hm || h > 23 || m > 59) {
    return { ok: false, prepared: refuse('No entendí la fecha o la hora. ¿Me la repites?') }
  }
  const at = zonedDate(d, h * 60 + m, ctx.timezone)
  // 2026-02-30 «existe» para Date.UTC: si al volver a la zona no es el mismo día, no es válida.
  if (localSlot(at, ctx.timezone).ymd !== d) {
    return { ok: false, prepared: refuse(`La fecha ${d} no existe. ¿Cuál es?`) }
  }
  if (at.getTime() <= ctx.now.getTime()) {
    return { ok: false, prepared: refuse('Esa fecha y hora ya pasaron. ¿Para cuándo es?') }
  }
  return { ok: true, value: at }
}

/** Asesor (U1…) del equipo, o null si no lo dijeron. `false` = dijeron uno que no existe. */
export function advisorOf(
  ctx: ActionCtx,
  ref: unknown,
): { id: string; name: string } | null | false {
  if (ref === undefined || ref === null || ref === '') return null
  return (typeof ref === 'string' && ctx.refs.U.get(ref)) || false
}
