import {
  COPILOT_ACTION_KINDS,
  type CopilotHistoryEntry,
  type CopilotHistoryPage,
  type CopilotHistoryQuery,
  type CopilotProposalState,
} from '@inmobiliaria/contracts'
import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import { copilotActions, copilotMembers, copilotMessages, copilotTurnTraces } from '../../db/schema'
import type { StorageService } from '../../integrations/storage'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { callRows, isCallMessage } from '../copilot-voice/history-calls'
import { isAttempt, summaries } from './history'
import { messageView, photosByUrl, savedPhotos, type UrlFor } from './history-media'
import { loadPeople, removedPerson } from './history-people'
import { propertyRefs, proposalOps, proposalRefs } from './history-proposals'
import { buildCopilotTrace } from './history-trace'
import type { CopilotAttachment, MediaRef } from './store'
import { voicePlayUrls } from './voice-playback'

/*
 * HILO de un chat del copiloto en la Bandeja (solo lectura, solo administradores):
 * pedidos con su autor (persona, nivel, usuario del equipo), respuestas, fotos y notas de voz como
 * en un chat de clientes, propuestas como tarjeta rica y la TRAZA DE LA IA bajo cada pedido (regla
 * E5). De lo más nuevo a lo más viejo por páginas (cursor = fecha); otra inmobiliaria = 404.
 */

const CHAT_NOT_FOUND = 'Chat del copiloto'

const proposalState = (status: string, expiresAt: Date, now: Date): CopilotProposalState => {
  if (status === 'pending') return expiresAt > now ? 'pending' : 'expired'
  return (
    (['applied', 'cancelled', 'expired', 'failed', 'superseded'] as const).find(
      (s) => s === status,
    ) ?? 'failed'
  )
}

const kindOf = (k: string) =>
  (COPILOT_ACTION_KINDS as readonly string[]).includes(k)
    ? (k as (typeof COPILOT_ACTION_KINDS)[number])
    : 'edit_property'

const summaryOf = (payload: unknown): string | null => {
  const s = (payload as { summary?: unknown } | null)?.summary
  return typeof s === 'string' && s.trim() ? s.slice(0, 2000) : null
}

export function copilotChatThread(
  scope: Scope,
  q: CopilotHistoryQuery,
  now: Date,
  urlFor: UrlFor,
  storage?: Pick<StorageService, 'keyFromUrl' | 'stat' | 'urlFor'>,
): Promise<CopilotHistoryPage> {
  return scope.db.read(async (tx) => {
    const [chat] = await summaries(tx, now, [q.chat])
    if (!chat) throw errors.notFound(CHAT_NOT_FOUND)
    const before = q.before ? new Date(q.before) : null
    const [msgs, acts, filtered, calls] = await Promise.all([
      tx
        .select({
          id: copilotMessages.id,
          at: copilotMessages.createdAt,
          direction: copilotMessages.direction,
          memberId: copilotMessages.memberId,
          who: copilotMessages.senderName,
          phone: copilotMessages.senderPhone,
          text: copilotMessages.text,
          media: copilotMessages.media,
          attachment: copilotMessages.attachment,
          requestId: copilotMessages.providerMessageId,
          status: copilotMessages.status,
          reason: copilotMessages.reason,
        })
        .from(copilotMessages)
        .where(
          and(
            eq(copilotMessages.chat, q.chat),
            before ? lt(copilotMessages.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(copilotMessages.createdAt), desc(copilotMessages.id))
        .limit(q.limit + 1),
      tx
        .select({ a: copilotActions, who: copilotMembers.name })
        .from(copilotActions)
        .leftJoin(copilotMembers, eq(copilotMembers.id, copilotActions.memberId))
        .where(
          and(
            eq(copilotActions.chat, q.chat),
            before ? lt(copilotActions.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(copilotActions.createdAt), desc(copilotActions.id))
        .limit(q.limit + 1),
      // Pedidos descartados por el filtro antes del turno: solo queda su traza (se ve suelta).
      tx
        .select()
        .from(copilotTurnTraces)
        .where(
          and(
            eq(copilotTurnTraces.chat, q.chat),
            eq(copilotTurnTraces.kind, 'filtered'),
            before ? lt(copilotTurnTraces.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(copilotTurnTraces.createdAt), desc(copilotTurnTraces.id))
        .limit(q.limit + 1),
      // las llamadas de WhatsApp de la persona (solo en su chat directo).
      callRows(tx, q.chat, before, q.limit + 1),
    ])
    const shown = msgs.filter((m) => !isAttempt(m))
    const requestIds = shown
      .filter((m) => m.direction === 'in' && m.requestId)
      .map((m) => m.requestId as string)
    const refs = proposalRefs(acts.map(({ a }) => a.payload))
    const sentUrls = shown
      .map((m) => m.attachment as CopilotAttachment | null)
      .flatMap((a) => (a?.type === 'image' ? [a.url] : []))
    const memberIds = [...msgs, ...acts.map(({ a }) => a), ...filtered, ...calls]
      .map((r) => r.memberId)
      .filter((id): id is string => Boolean(id))
    const [turns, people, saved, byUrl, props] = await Promise.all([
      requestIds.length
        ? tx
            .select()
            .from(copilotTurnTraces)
            .where(
              and(
                eq(copilotTurnTraces.chat, q.chat),
                eq(copilotTurnTraces.kind, 'turn'),
                inArray(copilotTurnTraces.requestId, requestIds),
              ),
            )
        : Promise.resolve([]),
      loadPeople(tx, memberIds),
      savedPhotos(
        tx,
        q.chat,
        [
          ...shown.flatMap((m) => {
            const ref = m.media as MediaRef | null
            return ref?.id ? [ref.id] : []
          }),
          ...refs.media,
        ],
        urlFor,
      ),
      photosByUrl(tx, [...sentUrls, ...refs.urls], urlFor),
      propertyRefs(tx, refs.props),
    ])
    const traceOf = new Map(turns.map((t) => [t.requestId, t]))
    // versión AAC de las notas de voz (Safari/iOS), solo las que ya existen.
    const play = storage
      ? await voicePlayUrls(
          storage,
          scope.auth.tenant.id,
          shown.map((m) => m.attachment as CopilotAttachment | null),
        )
      : new Map<string, string>()
    const media = { saved, byUrl, play }
    const entries: { at: Date; entry: CopilotHistoryEntry }[] = [
      ...msgs.map((m) => {
        const ignored = isAttempt(m)
        const view = ignored
          ? { kind: 'text' as const, media: null, photo: null, property: null }
          : messageView(m, media)
        const trace = m.direction === 'in' && m.requestId ? traceOf.get(m.requestId) : undefined
        const author =
          ignored || m.direction === 'out'
            ? null
            : m.memberId
              ? (people.get(m.memberId) ?? null)
              : removedPerson(m.who, m.phone)
        return {
          at: m.at,
          entry: {
            type: 'message' as const,
            id: m.id,
            at: m.at.toISOString(),
            direction: m.direction === 'out' ? ('out' as const) : ('in' as const),
            who: m.direction === 'out' ? null : m.who,
            // Nunca el texto de un no autorizado (no debería existir; se descarta igual).
            text: ignored ? null : m.text,
            ignored,
            hasMedia: !ignored && (m.media !== null || m.attachment !== null),
            ...(isCallMessage(m.requestId) ? { viaCall: true } : {}),
            ...view,
            author,
            trace: trace && !ignored ? buildCopilotTrace(trace) : null,
          },
        }
      }),
      ...acts.map(({ a, who }) => {
        const state = proposalState(a.status, a.expiresAt, now)
        const name = who ?? (a.memberId ? null : 'Persona quitada del copiloto')
        const confirmed = state === 'applied' || state === 'failed'
        return {
          at: a.createdAt,
          entry: {
            type: 'proposal' as const,
            id: a.id,
            at: a.createdAt.toISOString(),
            kind: kindOf(a.kind),
            // Persona ya quitada del copiloto: su propuesta se sigue viendo (A7).
            who: name,
            summary: summaryOf(a.payload),
            state,
            result: a.result,
            resolvedAt: a.resolvedAt?.toISOString() ?? null,
            expiresAt: a.expiresAt.toISOString(),
            author: a.memberId ? (people.get(a.memberId) ?? null) : removedPerson(null, null),
            ops: proposalOps(a.payload, state, { ...media, props }),
            // Solo quien la pidió puede confirmarla con el SÍ (turn.ts).
            confirmedBy: confirmed ? name : null,
            confirmedAt: confirmed ? (a.resolvedAt?.toISOString() ?? null) : null,
          },
        }
      }),
      ...calls.map((c) => ({
        at: c.at,
        entry: {
          type: 'call' as const,
          id: c.id,
          at: c.at.toISOString(),
          author: c.memberId ? (people.get(c.memberId) ?? null) : null,
          call: c.call,
        },
      })),
      ...filtered.map((t) => ({
        at: t.createdAt,
        entry: {
          type: 'trace' as const,
          id: t.id,
          at: t.createdAt.toISOString(),
          author: t.memberId ? (people.get(t.memberId) ?? null) : null,
          trace: buildCopilotTrace(t),
        },
      })),
    ].sort((x, y) => y.at.getTime() - x.at.getTime())
    let page = entries.slice(0, q.limit)
    const next = entries[q.limit]
    const oldest = page.at(-1)
    // No se parte un mismo milisegundo entre dos páginas (el cursor es la fecha).
    if (next && oldest && next.at.getTime() === oldest.at.getTime()) {
      const trimmed = page.filter((e) => e.at.getTime() !== oldest.at.getTime())
      if (trimmed.length) page = trimmed
    }
    const last = page.at(-1)
    return {
      chat,
      items: page.reverse().map((e) => e.entry),
      nextBefore: next && last ? last.at.toISOString() : null,
    }
  })
}
