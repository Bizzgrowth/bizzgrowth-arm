import {
  type InboxSpam,
  SPAM_CATEGORIES,
  SPAM_SOURCES,
  type SpamCategory,
  type SpamSource,
} from '@inmobiliaria/contracts'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversations } from '../../../db/schema'

/*
 * Marca de spam de UNA conversación en `conversations.context.spam` (jsonb, sin migración;
 * la del CONTACTO es `leads.spam_at`). Guarda el motivo para el equipo (Bandeja) y `active`:
 * si la conversación ya no está en pausa pero `active` sigue en true, una persona la devolvió al
 * Empleado IA por otro camino (interruptor, ficha del lead): se toma como «No es spam».
 */

export interface SpamState {
  active: boolean
  category: SpamCategory
  detail: string
  source: SpamSource
  at: string
  /** Cuándo y cómo se quitó (persona o reactivación automática por interés inmobiliario). */
  cleared_at: string | null
  cleared_by: 'team' | 'auto' | null
}

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback

/** Lee la marca (tolerante: cualquier forma rara → null). */
export function spamStateOf(context: unknown): SpamState | null {
  const raw =
    context && typeof context === 'object' ? (context as Record<string, unknown>).spam : null
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const at = typeof r.at === 'string' && !Number.isNaN(Date.parse(r.at)) ? r.at : null
  if (!at) return null
  return {
    active: r.active === true,
    category: oneOf(SPAM_CATEGORIES, r.category, 'other'),
    detail: typeof r.detail === 'string' ? r.detail.slice(0, 500) : '',
    source: oneOf(SPAM_SOURCES, r.source, 'detector'),
    at,
    cleared_at: typeof r.cleared_at === 'string' ? r.cleared_at : null,
    cleared_by: r.cleared_by === 'team' || r.cleared_by === 'auto' ? r.cleared_by : null,
  }
}

/** Lo que ve la Bandeja: solo si la conversación está en pausa POR spam. */
export function inboxSpamOf(conv: {
  botPaused: boolean
  botPausedReason: string | null
  context: unknown
}): InboxSpam | null {
  if (!conv.botPaused || conv.botPausedReason !== 'spam') return null
  const s = spamStateOf(conv.context)
  if (!s)
    return { category: 'other', detail: '', source: 'detector', at: new Date(0).toISOString() }
  return { category: s.category, detail: s.detail, source: s.source, at: s.at }
}

/** Guarda la marca (solo la clave `spam`; el resto de `context` queda igual). */
export async function saveSpamState(tx: Tx, conversationId: string, state: SpamState) {
  await tx
    .update(conversations)
    .set({
      context: sql`coalesce(${conversations.context}, '{}'::jsonb) || jsonb_build_object('spam', ${JSON.stringify(state)}::jsonb)`,
    })
    .where(eq(conversations.id, conversationId))
}
