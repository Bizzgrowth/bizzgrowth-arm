import type {
  CopilotHistoryChat,
  CopilotHistoryList,
  CopilotMessageKind,
  CopilotTeamMatch,
} from '@inmobiliaria/contracts'
import { and, desc, eq, gt, inArray, or, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  aiAlertTargets,
  copilotActions,
  copilotMembers,
  copilotMessages,
  leads,
} from '../../db/schema'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { directChatKey } from './gate'
import { loadPeople } from './history-people'

/*
 * HISTORIAL DEL COPILOTO en la Bandeja › «Copiloto» (solo lectura, solo administradores:
 * `settings:manage` y RLS `admins` de `copilot_messages`/`copilot_actions`). Una fila por chat (el
 * grupo o el chat directo de una persona): en un grupo las respuestas del copiloto no son de una
 * persona, así que el hilo es el del chat y cada pedido dice quién lo hizo. De quien NO está
 * autorizado nunca hubo texto (gate.ts): se ve como «intento ignorado». El copiloto sigue sin crear
 * leads ni chats de clientes.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Intentos de quien no está autorizado (sin texto, `retention.ts`). */
const ATTEMPTS = ['unknown_sender', 'pairing_failed']

const isoOf = (col: SQL | typeof copilotMessages.createdAt) =>
  sql<string>`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`

const memberOfChat = (chat: string) => {
  const id = chat.startsWith('directo:') ? chat.slice('directo:'.length) : ''
  return UUID_RE.test(id) ? id : null
}

/**
 * Auditoría 2 (H-OCULTO): «intento de un no autorizado» se decide SOLO por `status`/`reason`. Antes
 * también por `member_id` null, y al quitar a una persona (0486: su `member_id` queda en null) su
 * historial desaparecía de la Bandeja aunque la base lo conserva.
 */
export const isAttempt = (r: { reason: string | null; status: string }) =>
  r.status === 'ignored' && ATTEMPTS.includes(r.reason ?? '')

/** tipo del último mensaje para la lista («📷 Foto», «🎙️ Nota de voz»). */
function kindOfLast(l: { media: unknown; attachment: unknown }): CopilotMessageKind {
  const att = l.attachment as { type?: string } | null
  if (att?.type === 'voice') return 'voice'
  if (att?.type === 'image') return 'image'
  const ref = l.media as { kind?: string } | null
  return ref ? (ref.kind === 'document' ? 'document' : 'image') : 'text'
}

const preview = (text: string | null) =>
  text ? (text.length > 140 ? `${text.slice(0, 139)}…` : text) : null

/** Resumen de los chats (todos o los pedidos), del más reciente al más viejo. */
export async function summaries(tx: Tx, now: Date, only?: string[]): Promise<CopilotHistoryChat[]> {
  const scope = only ? inArray(copilotMessages.chat, only) : undefined
  const agg = await tx
    .select({
      chat: copilotMessages.chat,
      lastAt: isoOf(sql`max(${copilotMessages.createdAt})`),
      requests: sql<number>`(count(*) filter (where ${copilotMessages.direction} = 'in'
        and ${copilotMessages.status} <> 'ignored'))::int`,
      people: sql<string[] | null>`(array_agg(distinct ${copilotMessages.senderName})
        filter (where ${copilotMessages.direction} = 'in' and ${copilotMessages.status} <> 'ignored'
          and ${copilotMessages.senderName} is not null))`,
    })
    .from(copilotMessages)
    .where(scope)
    .groupBy(copilotMessages.chat)
    .orderBy(sql`max(${copilotMessages.createdAt}) desc`)
    .limit(100)
  if (!agg.length) return []
  const chats = agg.map((a) => a.chat)
  const memberIds = chats.map(memberOfChat).filter((id): id is string => id !== null)
  const groups = chats.filter((c) => c.endsWith('@g.us'))
  const [last, pending, members, targets] = await Promise.all([
    tx
      .selectDistinctOn([copilotMessages.chat], {
        chat: copilotMessages.chat,
        text: copilotMessages.text,
        direction: copilotMessages.direction,
        memberId: copilotMessages.memberId,
        reason: copilotMessages.reason,
        status: copilotMessages.status,
        media: copilotMessages.media,
        attachment: copilotMessages.attachment,
      })
      .from(copilotMessages)
      .where(inArray(copilotMessages.chat, chats))
      .orderBy(copilotMessages.chat, desc(copilotMessages.createdAt), desc(copilotMessages.id)),
    tx
      .select({ chat: copilotActions.chat, n: sql<number>`count(*)::int` })
      .from(copilotActions)
      .where(
        and(
          inArray(copilotActions.chat, chats),
          eq(copilotActions.status, 'pending'),
          gt(copilotActions.expiresAt, now),
        ),
      )
      .groupBy(copilotActions.chat),
    loadPeople(tx, memberIds),
    groups.length
      ? tx
          .select({ value: aiAlertTargets.value, label: aiAlertTargets.label })
          .from(aiAlertTargets)
          .where(and(eq(aiAlertTargets.kind, 'group'), inArray(aiAlertTargets.value, groups)))
      : Promise.resolve([]),
  ])
  const lastOf = new Map(last.map((l) => [l.chat, l]))
  const pendingOf = new Map(pending.map((p) => [p.chat, p.n]))
  const labelOf = new Map(targets.map((t) => [t.value, t.label]))
  return agg.map((a) => {
    const memberId = memberOfChat(a.chat)
    const l = lastOf.get(a.chat)
    const person = memberId ? (members.get(memberId) ?? null) : null
    const title = memberId
      ? (person?.name ?? 'Persona del equipo')
      : (labelOf.get(a.chat) ?? 'Grupo de WhatsApp')
    return {
      chat: a.chat,
      kind: memberId ? 'direct' : 'group',
      title,
      people: (a.people ?? []).slice(0, 5),
      lastAt: a.lastAt,
      lastText: l && !isAttempt(l) ? preview(l.text) : null,
      lastFrom: !l || isAttempt(l) ? 'ignored' : l.direction === 'out' ? 'copilot' : 'team',
      requests: a.requests,
      pending: pendingOf.get(a.chat) ?? 0,
      person,
      lastKind: l && !isAttempt(l) ? kindOfLast(l) : null,
    }
  })
}

export function listCopilotChats(scope: Scope, now: Date): Promise<CopilotHistoryList> {
  return scope.db.read(async (tx) => ({ items: await summaries(tx, now) }))
}

/**
 * ¿El cliente de un chat es una persona del copiloto conectada (mismo celular o LID)? Para el aviso
 * discreto en su chat de cliente. Lead de otra inmobiliaria o inexistente: el mismo 404.
 */
export function copilotTeamMatch(scope: Scope, leadId: string): Promise<CopilotTeamMatch> {
  return scope.db.read(async (tx) => {
    const [lead] = await tx
      .select({ channel: leads.channel, phone: leads.phone, lid: leads.whatsappLid })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1)
    if (!lead) throw errors.notFound('Lead')
    const conds = [
      ...(lead.phone ? [eq(copilotMembers.phone, lead.phone)] : []),
      ...(lead.lid ? [eq(copilotMembers.lid, lead.lid)] : []),
    ]
    if (lead.channel !== 'whatsapp' || !conds.length) return { match: null }
    const [member] = await tx
      .select({ id: copilotMembers.id, name: copilotMembers.name })
      .from(copilotMembers)
      .where(and(eq(copilotMembers.status, 'authorized'), or(...conds)))
      .orderBy(copilotMembers.createdAt)
      .limit(1)
    if (!member) return { match: null }
    const chat = directChatKey(member.id)
    const [any] = await tx
      .select({ id: copilotMessages.id })
      .from(copilotMessages)
      .where(eq(copilotMessages.chat, chat))
      .limit(1)
    return { match: { memberName: member.name, chat: any ? chat : null } }
  })
}
