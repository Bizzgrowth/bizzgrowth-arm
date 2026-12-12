import { isOnlyEmojis } from '@inmobiliaria/contracts'
import { and, desc, eq, gte, isNotNull, or } from 'drizzle-orm'
import { copilotActions, copilotMessages } from '../../db/schema'
import type { ProviderMessageRef } from '../../integrations/whatsapp'
import { lidJid } from '../../integrations/whatsapp/identity'
import { digits } from '../../integrations/whatsapp/phone'
import type { InboundJob, PipelineDeps } from '../messaging/pipeline/shared'
import { jobIdentity } from '../messaging/pipeline/shared'
import type { ResolvedChannel } from '../whatsapp/channels'
import { reportFailure } from './errors'
import type { CopilotChat, MemberRow } from './gate'

/*
 * bitácora corta del copiloto (`copilot_messages`): lo que pidió cada persona AUTORIZADA y
 * lo que respondió el copiloto (memoria del chat, ids propios para reconocer cuándo le responden,
 * límite por minuto). Lo de quien no está autorizado nunca llega aquí con texto (gate.ts).
 */

type Deps = Pick<PipelineDeps, 'data' | 'logger' | 'integrations'>

/**
 * HISTORIAL que recibe la IA («no se le envía un historial enorme»):
 *   - GRUPO = un hilo por persona: solo sus pedidos y las respuestas del copiloto A ELLA (las
 *     salidas guardan `member_id`), de los últimos 30 min, máximo 8 líneas; nunca líneas de otra
 *     persona (en un grupo con varias, la IA mezclaba el 406 de una con el 101 de otra).
 *   - CHAT DIRECTO = un solo hilo: los últimos 12 mensajes de las últimas 2 h.
 * Cada línea se recorta a 400 caracteres (la ayuda entera entraba como una línea). El mensaje
 * CITADO viaja aparte, completo hasta 1.500 caracteres, aunque sea más viejo que la ventana.
 */
export const COPILOT_HISTORY = {
  group: { lines: 8, minutes: 30 },
  direct: { lines: 12, minutes: 120 },
  lineChars: 400,
  quotedChars: 1500,
} as const
/** Ventana para juntar las fotos de un álbum con el pedido (mismo remitente y chat). */
export const COPILOT_ALBUM_MINUTES = 2

export interface MediaRef {
  id: string
  mime: string
  kind: 'image' | 'document'
  filename?: string | null
}

/**
 * lo que la Bandeja › Copiloto muestra además del texto (`copilot_messages.attachment`): la
 * nota de voz de la persona (audio PRIVADO ya guardado por `processMedia`; su transcripción es el
 * texto) o una foto de un apartamento que el copiloto envió (URL pública de la propiedad).
 */
export type CopilotAttachment =
  /** `expired`: pasaron los días de retención del audio: sin archivo, queda la transcripción. */
  | { type: 'voice'; url: string; mime: string; size: number; expired?: boolean }
  | { type: 'image'; url: string; caption: string; propertyId: string }
  /** vista previa de una imagen editada o creada con IA (archivo privado del chat). */
  | { type: 'ai_image'; url: string; caption: string; imageId: string }
  /** video para estados que armó el copiloto (archivo privado del chat). */
  | { type: 'video'; url: string; caption: string; durationMs: number | null; size: number | null }

export async function recordIn(
  deps: Deps,
  a: {
    tenantId: string
    chat: CopilotChat
    member: MemberRow
    messageId: string
    text: string | null
    status: 'handled' | 'ignored' | 'error'
    reason?: string | null
    media?: MediaRef | null
    attachment?: CopilotAttachment | null
  },
) {
  await deps.data.withSystem((tx) =>
    tx.insert(copilotMessages).values({
      tenantId: a.tenantId,
      chat: a.chat.chat,
      memberId: a.member.id,
      direction: 'in',
      providerMessageId: a.messageId || null,
      senderPhone: a.member.phone,
      senderLid: a.member.lid,
      senderName: a.member.name,
      text: a.text?.slice(0, 4000) ?? null,
      media: a.media ?? null,
      attachment: a.attachment ?? null,
      status: a.status,
      reason: a.reason ?? null,
      // Hora del reloj de la API (la misma con que se miden el álbum y el límite por minuto).
      createdAt: deps.integrations.clock.now(),
    }),
  )
}

const clipLine = (t: string) =>
  t.length > COPILOT_HISTORY.lineChars ? `${t.slice(0, COPILOT_HISTORY.lineChars)}…` : t

/** Historial para la IA (de lo más viejo a lo más nuevo): ver `COPILOT_HISTORY`. */
export async function chatHistory(
  deps: Deps,
  a: { tenantId: string; chat: Pick<CopilotChat, 'chat' | 'group'>; memberId: string; now: Date },
) {
  const rule = a.chat.group ? COPILOT_HISTORY.group : COPILOT_HISTORY.direct
  const since = new Date(a.now.getTime() - rule.minutes * 60_000)
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({
          direction: copilotMessages.direction,
          name: copilotMessages.senderName,
          text: copilotMessages.text,
          memory: copilotMessages.memoryText,
        })
        .from(copilotMessages)
        .where(
          and(
            eq(copilotMessages.tenantId, a.tenantId),
            eq(copilotMessages.chat, a.chat.chat),
            or(isNotNull(copilotMessages.text), isNotNull(copilotMessages.memoryText)),
            gte(copilotMessages.createdAt, since),
            // Grupo: solo el hilo de ESA persona (sus pedidos y lo que se le respondió a ella).
            ...(a.chat.group ? [eq(copilotMessages.memberId, a.memberId)] : []),
          ),
        )
        .orderBy(desc(copilotMessages.createdAt))
        .limit(rule.lines),
    { readOnly: true },
  )
  // (B7): un emoji (👍 de una reacción o de un mensaje) nunca llega a la IA, tampoco en la
  // memoria del chat.
  const said = rows.filter((r) => !(r.direction === 'in' && isOnlyEmojis(r.text ?? '')))
  return said.reverse().map((r) => ({
    role: r.direction === 'out' ? ('assistant' as const) : ('user' as const),
    ...(r.direction === 'in' && r.name ? { name: r.name } : {}),
    // la nota corta (si la hay) en lugar del texto real, para no inflar los tokens.
    text: clipLine(r.memory ?? r.text ?? ''),
  }))
}

/**
 * ¿el mensaje citado es una respuesta del copiloto a OTRA persona? (en un grupo, citarla es
 * un pedido nuevo de quien cita: nunca confirma ni corrige la propuesta ajena).
 */
export async function quotedForOther(
  deps: Deps,
  a: { tenantId: string; chat: string; quotedId: string | null | undefined; memberId: string },
): Promise<boolean> {
  if (!a.quotedId) return false
  const quotedId = a.quotedId
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ memberId: copilotMessages.memberId })
        .from(copilotMessages)
        .where(
          and(
            eq(copilotMessages.tenantId, a.tenantId),
            eq(copilotMessages.chat, a.chat),
            eq(copilotMessages.direction, 'out'),
            eq(copilotMessages.providerMessageId, quotedId),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  return Boolean(row?.memberId && row.memberId !== a.memberId)
}

/** Fotos que la persona mandó al chat en los últimos minutos sin mencionar al copiloto. */
export async function bufferedMedia(
  deps: Deps,
  tenantId: string,
  chat: string,
  memberId: string,
  now: Date,
): Promise<MediaRef[]> {
  const since = new Date(now.getTime() - COPILOT_ALBUM_MINUTES * 60_000)
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ media: copilotMessages.media })
        .from(copilotMessages)
        .where(
          and(
            eq(copilotMessages.tenantId, tenantId),
            eq(copilotMessages.chat, chat),
            eq(copilotMessages.memberId, memberId),
            eq(copilotMessages.reason, 'album'),
            gte(copilotMessages.createdAt, since),
          ),
        )
        .orderBy(copilotMessages.createdAt),
    { readOnly: true },
  )
  const used = await usedMedia(deps, { tenantId, chat, memberId, since })
  return rows
    .map((r) => r.media as MediaRef | null)
    .filter((m): m is MediaRef => Boolean(m) && !used.has(m?.id ?? ''))
}

/**
 * Fotos que ya quedaron en una propuesta (no se vuelven a juntar con otro pedido). antes se
 * marcaban reescribiendo la bitácora (`album_used`); ahora la bitácora es de solo agregar (0486) y
 * se deduce de las propuestas recientes de esa persona en ese chat.
 */
async function usedMedia(
  deps: Deps,
  a: { tenantId: string; chat: string; memberId: string; since: Date },
): Promise<Set<string>> {
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ payload: copilotActions.payload })
        .from(copilotActions)
        .where(
          and(
            eq(copilotActions.tenantId, a.tenantId),
            eq(copilotActions.chat, a.chat),
            eq(copilotActions.memberId, a.memberId),
            gte(copilotActions.createdAt, a.since),
          ),
        ),
    { readOnly: true },
  )
  const ids = rows.flatMap((r) =>
    ((r.payload as { ops?: { kind: string; payload: { media?: { id: string }[] } }[] }).ops ?? [])
      .filter((o) => o.kind === 'add_photos')
      .flatMap((o) => (o.payload.media ?? []).map((m) => m.id)),
  )
  return new Set(ids)
}

/**
 * Responde en el chat citando el mensaje de la persona (si la cita falla, sin cita) y guarda el id
 * propio para reconocer las respuestas. Devuelve el id en WhatsApp o null si no salió.
 */
const HISTORY_REDACTED = /no quedan en (este|el) historial/i

export async function replyInChat(
  deps: Deps,
  channel: ResolvedChannel,
  a: {
    tenantId: string
    chat: Pick<CopilotChat, 'chat' | 'group'>
    to: string
    text: string
    quote?: ProviderMessageRef
    /** nota corta que lee la IA como memoria (sin datos personales); NO es lo que se guarda como texto. */
    log?: string
    /** a quién se le responde (su hilo en un grupo). */
    member?: Pick<MemberRow, 'id'> | null
  },
): Promise<string | null> {
  let id: string | null = null
  try {
    const sent = await channel.provider.sendText(
      a.to,
      a.text,
      a.quote ? { replyTo: a.quote } : undefined,
    )
    id = sent.messageId
  } catch {
    try {
      id = (await channel.provider.sendText(a.to, a.text)).messageId
    } catch (err) {
      // No se le puede avisar por el mismo chat: queda con su código para el monitor.
      await reportFailure(
        deps,
        a.tenantId,
        { code: 'send_failed', message: '' },
        { stage: 'reply', chat: a.chat.group ? 'grupo' : 'celular' },
        err,
      )
      return null
    }
  }
  // Datos personales (notas de un cliente, contacto de un propietario; Ley 1581): la nota dice que
  // «no quedan en este historial», así que NO se guarda el texto enviado, solo la nota.
  const redacted = Boolean(a.log && HISTORY_REDACTED.test(a.log))
  await deps.data.withSystem((tx) =>
    tx.insert(copilotMessages).values({
      tenantId: a.tenantId,
      chat: a.chat.chat,
      // por qué línea salió (una cita solo despierta a la línea que lo envió).
      channelId: channel.row.id,
      direction: 'out',
      memberId: a.member?.id ?? null,
      providerMessageId: id,
      // SIEMPRE lo que se envió (lo que ve la Bandeja y la auditoría); la nota corta solo
      // viaja a la IA como memoria del chat (`memory_text`, ver `chatHistory`).
      text: (redacted ? (a.log as string) : a.text).slice(0, 4000),
      memoryText: !redacted && a.log ? a.log.slice(0, 4000) : null,
      status: 'sent',
      createdAt: deps.integrations.clock.now(),
    }),
  )
  return id
}

/**
 * foto de un apartamento que el copiloto ENVIÓ («muéstrame la 3»): queda en el hilo de la
 * persona (sin texto: la IA no la lee como historial) para que la Bandeja la muestre.
 */
export async function recordSentPhoto(
  deps: Deps,
  channel: ResolvedChannel,
  a: {
    tenantId: string
    chat: Pick<CopilotChat, 'chat'>
    member: Pick<MemberRow, 'id'>
    messageId: string | null
    photo: Extract<CopilotAttachment, { type: 'image' }>
  },
) {
  await deps.data.withSystem((tx) =>
    tx.insert(copilotMessages).values({
      tenantId: a.tenantId,
      chat: a.chat.chat,
      channelId: channel.row.id,
      direction: 'out',
      memberId: a.member.id,
      providerMessageId: a.messageId,
      text: null,
      attachment: a.photo,
      status: 'sent',
      createdAt: deps.integrations.clock.now(),
    }),
  )
}

/**
 * Referencia para citar el mensaje de la persona. En un grupo lleva su JID como autor
 * (`participant`): sin él WhatsApp muestra la respuesta vacía.
 */
export function quoteOf(job: InboundJob): ProviderMessageRef {
  const ref: ProviderMessageRef = { id: job.messageId, fromMe: false, text: job.text }
  if (!job.isGroup) return ref
  const id = jobIdentity(job)
  const participant = id.lid
    ? lidJid(id.lid)
    : id.phone
      ? `${digits(id.phone)}@s.whatsapp.net`
      : null
  return participant ? { ...ref, participant } : ref
}
