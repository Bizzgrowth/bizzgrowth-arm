import type { AssistantPauseReason } from '@inmobiliaria/contracts'
import { ASSISTANT_PAUSE_REASONS } from '@inmobiliaria/contracts'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversations } from '../../../db/schema'
import { STRIKE_WINDOW_HOURS } from './limits'

/*
 * Estado del antiabuso por conversación, en `conversations.context.abuse` (jsonb que ya
 * existía y no usaba nadie: sin migración). Guarda:
 *  - `active`: la pausa vigente es del antiabuso. Si la conversación ya NO está en pausa pero
 *    `active` sigue en true, una persona la devolvió al asistente (Bandeja, escalación resuelta,
 *    `#ia on`): se limpian los avisos y se cuenta desde ese momento.
 *  - `resume_at`: fin del enfriamiento (reloj de la API); nulo = solo una persona la reanuda.
 *  - `since`: los detectores miran mensajes desde aquí (fecha `created_at` de la base), para no
 *    volver a pausar por los mismos mensajes que ya causaron la pausa anterior.
 *  - `strikes`: pausas automáticas de las últimas 24 h (la segunda ya no se reanuda sola).
 */

export interface AbuseStrike {
  reason: AssistantPauseReason
  at: string
}

export interface AbuseState {
  active: boolean
  reason: AssistantPauseReason | null
  resume_at: string | null
  /** Minutos del enfriamiento vigente (para la nota al reanudar). */
  cooldown_minutes: number | null
  since: string | null
  /** Desde cuándo cuentan los topes POR CONVERSACIÓN (reloj de la API; tras una reanudación). */
  budget_since: string | null
  strikes: AbuseStrike[]
}

const EMPTY: AbuseState = {
  active: false,
  reason: null,
  resume_at: null,
  cooldown_minutes: null,
  since: null,
  budget_since: null,
  strikes: [],
}

const isReason = (v: unknown): v is AssistantPauseReason =>
  typeof v === 'string' && (ASSISTANT_PAUSE_REASONS as readonly string[]).includes(v)

/** La pausa vigente es del antiabuso (no la de una persona ni la de una falla). */
export const isAbusePause = (reason: string | null | undefined): reason is AssistantPauseReason =>
  isReason(reason)
const isoOrNull = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null)

/** Lee el estado de `conversations.context` (tolerante: cualquier forma rara → vacío). */
export function abuseStateOf(context: unknown): AbuseState {
  const raw =
    context && typeof context === 'object' ? (context as Record<string, unknown>).abuse : null
  if (!raw || typeof raw !== 'object') return { ...EMPTY, strikes: [] }
  const r = raw as Record<string, unknown>
  const strikes = Array.isArray(r.strikes)
    ? r.strikes.flatMap((s) => {
        const o = s as Record<string, unknown>
        const at = isoOrNull(o?.at)
        return o && isReason(o.reason) && at ? [{ reason: o.reason, at }] : []
      })
    : []
  return {
    active: r.active === true,
    reason: isReason(r.reason) ? r.reason : null,
    resume_at: isoOrNull(r.resume_at),
    cooldown_minutes:
      typeof r.cooldown_minutes === 'number' && r.cooldown_minutes > 0 ? r.cooldown_minutes : null,
    since: isoOrNull(r.since),
    budget_since: isoOrNull(r.budget_since),
    strikes: strikes.slice(-10),
  }
}

/** Avisos dentro de la ventana de 24 h. */
export function recentStrikes(state: AbuseState, now: Date): AbuseStrike[] {
  const from = now.getTime() - STRIKE_WINDOW_HOURS * 3_600_000
  return state.strikes.filter((s) => Date.parse(s.at) >= from)
}

/** Guarda el estado (solo la clave `abuse`; el resto de `context` queda igual). */
export async function saveAbuseState(tx: Tx, conversationId: string, state: AbuseState) {
  await tx
    .update(conversations)
    .set({
      context: sql`coalesce(${conversations.context}, '{}'::jsonb) || jsonb_build_object('abuse', ${JSON.stringify(state)}::jsonb)`,
    })
    .where(eq(conversations.id, conversationId))
}
