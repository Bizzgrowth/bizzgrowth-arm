import type {
  LeadCloseSuggestion,
  LeadClosingStatus,
  LeadVerificationSignal,
} from '@inmobiliaria/contracts'
import { LEAD_CLOSING_STATUSES } from '@inmobiliaria/contracts'
import { and, isNotNull, isNull, type SQL, sql } from 'drizzle-orm'
import { leadCloseSuggestions, leads } from '../../db/schema'

/*
 * piezas sin dependencias del módulo (las usan el repositorio de leads, el pipeline de
 * mensajería, el bot-gateway y el dashboard sin crear ciclos de importación).
 */

/**
 * la fila es LEAD y no un CONTACTO (el equipo le escribió primero y la persona aún no
 * responde: `lead_since` NULL, ver `contact.ts`). Todo listado, conteo, métrica, reporte o
 * automatización "de leads" lo exige; la Bandeja y la ficha (por id) no.
 */
export const isLead = isNotNull(leads.leadSince)

/** `isLead` en SQL crudo sobre una fila de `public.leads` (sin alias). */
export const IS_LEAD_SQL = sql.raw('lead_since is not null')

/**
 * Identidades del EQUIPO de la inmobiliaria (personas del copiloto por celular o LID,
 * usuarios activos del panel con celular y los números propios de la línea): quien es del equipo y
 * le escribe a la línea NO es un cliente: «a nosotros nos contó como
 * clientes»). `team_contact_keys()` (migración 0496, SECURITY DEFINER) devuelve SOLO las claves del
 * tenant de la transacción, para cualquier rol (la lista del copiloto solo la lee el administrador);
 * como subconsulta escalar se evalúa una vez por consulta.
 */
const TEAM_KEYS = sql.raw('(select public.team_contact_keys())::text[]')

/** El lead NO es una persona del equipo (columnas de `leads` calificadas: sirve con uniones). */
export const notTeamLead: SQL = sql`not (coalesce(${leads.phone}, '') = any (${TEAM_KEYS}) or coalesce(${leads.whatsappLid}, '') = any (${TEAM_KEYS}))`

/** `notTeamLead` en SQL crudo sobre una fila de `public.leads` (sin alias). */
const NOT_TEAM_LEAD_RAW =
  "not (coalesce(phone, '') = any ((select public.team_contact_keys())::text[]) or coalesce(whatsapp_lid, '') = any ((select public.team_contact_keys())::text[]))"

/**
 * PREDICADO ÚNICO de "lead que cuenta en las métricas": lead (no un contacto que aún no
 * responde) y verificado (los "Me interesa" del portal sin señal real no inflan leads
 * nuevos, conversión, embudo, por semana ni sin contactar). SQL crudo sobre una fila de
 * `public.leads` (sin alias). tampoco cuenta el que el Empleado IA marcó como spam.
 * ni una persona del equipo que le escribió a la línea (Dashboard y copiloto, paridad).
 */
export const VERIFIED_LEAD_SQL = sql.raw(
  `lead_since is not null and verified_at is not null and spam_at is null and ${NOT_TEAM_LEAD_RAW}`,
)

/** `VERIFIED_LEAD_SQL` con columnas calificadas (para consultas con uniones, p. ej. el tablero). */
export const countedLead = and(
  isLead,
  isNotNull(leads.verifiedAt),
  isNull(leads.spamAt),
  notTeamLead,
) as SQL

const CLOSING = new Set<string>(LEAD_CLOSING_STATUSES)

export const isClosingStatus = (s: string | null | undefined): s is LeadClosingStatus =>
  Boolean(s && CLOSING.has(s))

/** Campos a fijar si el lead aún no está verificado (vacío si ya lo estaba). */
export function verifyPatch(
  lead: { verifiedAt: Date | null },
  via: LeadVerificationSignal,
  userId: string | null = null,
): Partial<typeof leads.$inferInsert> {
  if (lead.verifiedAt) return {}
  return { verifiedAt: new Date(), verifiedVia: via, verifiedBy: userId }
}

/** Columna calculada del listado: la sugerencia pendiente del lead como JSON (o null). */
export const pendingCloseSuggestionExpr = sql<RawCloseSuggestion | null>`(
  select json_build_object(
    'id', s.id, 'suggestedStatus', s.suggested_status, 'reason', s.reason,
    'evidenceText', s.evidence_text, 'evidenceMessageId', s.evidence_message_id,
    'evidenceAt', to_char(s.evidence_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'createdAt', to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  from ${leadCloseSuggestions} s
  where s.lead_id = "leads"."id" and s.status = 'pending'
  limit 1)`

export interface RawCloseSuggestion {
  id: string
  suggestedStatus: string
  reason: string | null
  evidenceText: string | null
  evidenceMessageId: string | null
  evidenceAt: string | null
  createdAt: string
}

export function toCloseSuggestion(r: RawCloseSuggestion | null): LeadCloseSuggestion | null {
  if (!r || !isClosingStatus(r.suggestedStatus)) return null
  return {
    id: r.id,
    suggestedStatus: r.suggestedStatus,
    reason: r.reason,
    evidence: { text: r.evidenceText, at: r.evidenceAt, messageId: r.evidenceMessageId },
    createdAt: r.createdAt,
  }
}

/** Filtro "con sugerencia de cierre pendiente" del listado y del tablero. */
export const hasPendingCloseSuggestion = sql`exists (select 1 from ${leadCloseSuggestions} s
  where s.lead_id = "leads"."id" and s.status = 'pending')`
