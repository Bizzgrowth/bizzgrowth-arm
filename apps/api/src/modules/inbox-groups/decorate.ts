import {
  COPILOT_MARK_STATUSES,
  type GroupAuthor,
  type MessageCopilot,
  maskPhone,
} from '@inmobiliaria/contracts'
import { and, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  conversations,
  copilotActions,
  copilotMessages,
  type messages,
  whatsappGroups,
} from '../../db/schema'
import { authorDisplayName, authorNames, readAuthor, type StoredAuthor } from './author'

/*
 * Lo que un mensaje de GRUPO añade al leerlo en la Bandeja:
 *  - `groupAuthor`: quién lo escribió (usuario del equipo → persona del copiloto → nombre de
 *    WhatsApp), su celular (la API lo enmascara por rol, FIELD_POLICY) y si fue la línea.
 *  - `copilot`: el copiloto lo atendió o es su respuesta, con la propuesta que resume y la clave
 *    de su chat en Bandeja › Copiloto (enlace a la traza). Se lee con la RLS de quien mira:
 *    `copilot_messages`/`copilot_actions` solo los ve el administrador, así que al resto no le
 *    llega (paridad con Bandeja › Copiloto, `settings:manage`).
 */

type MessageRow = typeof messages.$inferSelect

export interface GroupFields {
  author: GroupAuthor
  copilot: MessageCopilot | null
}

const markStatus = (s: string): MessageCopilot['status'] =>
  (COPILOT_MARK_STATUSES as readonly string[]).includes(s)
    ? (s as MessageCopilot['status'])
    : 'handled'

/** Jid del grupo de cada conversación de grupo (para cruzar con el chat del copiloto). */
async function groupJids(tx: Tx, convIds: string[]): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: conversations.id, jid: whatsappGroups.jid })
    .from(conversations)
    .innerJoin(whatsappGroups, eq(whatsappGroups.id, conversations.groupId))
    .where(inArray(conversations.id, convIds))
  return new Map(rows.map((r) => [r.id, r.jid]))
}

/** Marcas del copiloto por id del mensaje en WhatsApp (solo lo que la RLS deja ver). */
async function copilotMarks(tx: Tx, jids: string[], providerIds: string[]) {
  if (!jids.length || !providerIds.length) return new Map<string, MessageCopilot>()
  const [logs, proposals] = await Promise.all([
    tx
      .select({
        chat: copilotMessages.chat,
        id: copilotMessages.providerMessageId,
        direction: copilotMessages.direction,
        status: copilotMessages.status,
      })
      .from(copilotMessages)
      .where(
        and(
          inArray(copilotMessages.chat, jids),
          inArray(copilotMessages.providerMessageId, providerIds),
        ),
      ),
    tx
      .select({
        id: copilotActions.summaryMessageId,
        kind: copilotActions.kind,
        status: copilotActions.status,
      })
      .from(copilotActions)
      .where(
        and(
          inArray(copilotActions.chat, jids),
          inArray(copilotActions.summaryMessageId, providerIds),
        ),
      ),
  ])
  const byProposal = new Map(proposals.flatMap((p) => (p.id ? [[p.id, p] as const] : [])))
  const out = new Map<string, MessageCopilot>()
  for (const l of logs) {
    if (!l.id) continue
    const p = byProposal.get(l.id)
    out.set(l.id, {
      direction: l.direction === 'out' ? 'out' : 'in',
      status: markStatus(l.status),
      chat: l.chat,
      proposal: p ? { kind: p.kind, status: p.status } : null,
    })
  }
  return out
}

export interface GroupDecoration {
  fields: Map<string, GroupFields>
  /** Nombre del autor de cada mensaje CITADO de un grupo (por id del mensaje citado). */
  quoteNames: Map<string, string>
}

/** Nombre corto del autor en una cita (sin nombre: el celular enmascarado, para todos los roles). */
function quoteName(a: StoredAuthor, names: Awaited<ReturnType<typeof authorNames>>): string {
  const name = authorDisplayName(a, names)
  if (name) return name
  if (a.line) return 'La línea'
  return a.phone ? maskPhone(a.phone) : 'Participante'
}

/** Campos de grupo por id de mensaje (vacío si ninguno es de un grupo). */
export async function groupFieldsOf(
  tx: Tx,
  rows: readonly MessageRow[],
  quoted: readonly { id: string; author: unknown }[] = [],
): Promise<GroupDecoration> {
  const grouped = rows.flatMap((r) => {
    const a = readAuthor(r.author)
    return a ? [{ row: r, author: a }] : []
  })
  const quotedAuthors = quoted.flatMap((q) => {
    const a = readAuthor(q.author)
    return a ? [{ id: q.id, author: a }] : []
  })
  if (!grouped.length && !quotedAuthors.length) return { fields: new Map(), quoteNames: new Map() }
  const authors: StoredAuthor[] = [
    ...grouped.map((g) => g.author),
    ...quotedAuthors.map((q) => q.author),
  ]
  const convIds = [...new Set(grouped.map((g) => g.row.conversationId))]
  const providerIds = grouped.flatMap((g) =>
    g.row.whatsappMessageId ? [g.row.whatsappMessageId] : [],
  )
  const [names, jids] = await Promise.all([
    authorNames(tx, authors),
    convIds.length ? groupJids(tx, convIds) : Promise.resolve(new Map<string, string>()),
  ])
  const marks = await copilotMarks(tx, [...new Set(jids.values())], providerIds)
  const out = new Map<string, GroupFields>()
  for (const { row, author } of grouped) {
    const jid = jids.get(row.conversationId)
    const mark = row.whatsappMessageId ? marks.get(row.whatsappMessageId) : undefined
    out.set(row.id, {
      author: {
        key: author.key,
        name: authorDisplayName(author, names),
        phone: author.phone,
        team: author.userId ? 'user' : author.memberId ? 'member' : null,
        line: author.line,
      },
      copilot: mark && mark.chat === jid ? mark : null,
    })
  }
  const quoteNames = new Map(quotedAuthors.map((q) => [q.id, quoteName(q.author, names)]))
  return { fields: out, quoteNames }
}
