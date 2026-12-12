import {
  MENU_OPTION_PREFIX,
  type MessageChoice,
  type MessageMenu,
  messageMenuSchema,
} from '@inmobiliaria/contracts'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { messages } from '../../../db/schema'
import { matchMenuReply } from './match'

/*
 * ¿El mensaje del cliente es la elección de un menú VIGENTE de su conversación?
 *  1. Si cita un mensaje con menú (Meta `context.id`, QR `contextInfo.stanzaId`), vale ESE menú.
 *  2. Por la API oficial, el id del botón o la fila (`menu:…`) se busca en los menús vigentes.
 *  3. Si no, el menú vigente MÁS RECIENTE (con dos abiertos gana el último). El número suelto
 *     («2») solo cuenta si ese menú es lo último que escribió el asistente; el texto de la
 *     opción («Ver fotos») cuenta aunque después haya escrito otra cosa.
 * Vigente = no venció (`expiresAt`, «Vigencia» en la configuración). Lo que no corresponde a un
 * menú vigente sigue el flujo normal como texto (devuelve null).
 */

const RECENT_MENUS = 5

export interface MenuReplyInput {
  conversationId: string
  text: string
  buttonPayload: string | null
  quotedId?: string | null
  now: Date
}

interface OpenMenu {
  rowId: string
  externalId: string | null
  menu: MessageMenu
}

const vigente = (m: MessageMenu, now: Date) =>
  !m.expiresAt || new Date(m.expiresAt).getTime() > now.getTime()

async function openMenus(tx: Tx, conversationId: string, now: Date): Promise<OpenMenu[]> {
  const rows = await tx
    .select({
      id: messages.id,
      externalId: messages.whatsappMessageId,
      details: messages.details,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.role, 'assistant'),
        sql`${messages.details} -> 'menu' is not null`,
        sql`${messages.deletedAt} is null`,
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(RECENT_MENUS)
  const out: OpenMenu[] = []
  for (const r of rows) {
    const parsed = messageMenuSchema.safeParse((r.details as { menu?: unknown } | null)?.menu)
    if (parsed.success && vigente(parsed.data, now)) {
      out.push({ rowId: r.id, externalId: r.externalId, menu: parsed.data })
    }
  }
  return out
}

async function lastAssistantId(tx: Tx, conversationId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.role, 'assistant')))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  return row?.id ?? null
}

export async function resolveMenuReply(
  tx: Tx,
  input: MenuReplyInput,
): Promise<MessageChoice | null> {
  const menus = await openMenus(tx, input.conversationId, input.now)
  if (menus.length === 0) return null
  const raw = input.text.trim().slice(0, 200) || null

  // 1–2. Botón o fila de la API oficial: su id.
  const payload = input.buttonPayload?.trim() ?? ''
  if (payload.startsWith(MENU_OPTION_PREFIX)) {
    const quoted = menus.find((m) => input.quotedId && m.externalId === input.quotedId)
    for (const m of quoted ? [quoted] : menus) {
      const option = m.menu.options.find((o) => o.id === payload)
      if (option) {
        return {
          optionId: option.id,
          title: option.title,
          via: 'button',
          menuMessageId: m.rowId,
          raw,
        }
      }
    }
    return null
  }

  // 1. Cita un menú vigente: vale ese (con número).
  const quoted = input.quotedId ? menus.find((m) => m.externalId === input.quotedId) : undefined
  const target = quoted ?? menus[0]
  if (!target) return null
  // Número suelto: si cita el menú; o si el menú fue lo ÚLTIMO del asistente y su mensaje no dejó
  // una pregunta propia pendiente (auditoría 2, H-MENU-DATO: «3» a «¿cuántas habitaciones?»).
  const numbers = quoted
    ? true
    : !target.menu.pendingQuestion &&
      (await lastAssistantId(tx, input.conversationId)) === target.rowId
  const hit = matchMenuReply(input.text, target.menu.options, { numbers })
  const option = hit ? target.menu.options[hit.index] : undefined
  if (!hit || !option) return null
  return {
    optionId: option.id,
    title: option.title,
    via: hit.via,
    menuMessageId: target.rowId,
    raw,
  }
}

/**
 * Lo que la IA lee de un menú o una elección (historial y turno; `ai-trace.ts`).
 * (): el menú ofrecido iba PEGADO al final del texto del asistente («¿Qué te
 * gustaría hacer? [opciones que se le ofrecieron: 1. Agendar visita · …]») y el modelo, que imita
 * sus mensajes anteriores, lo copiaba al cliente. Ahora es una línea APARTE, rotulada como nota
 * interna, sin numerar (el número invitaba a escribir la lista); sirve para que la IA sepa que ya
 * lo ofreció («sin menú si ya lo ofreciste en tu mensaje anterior»). El filtro de salida
 * (`assistant/internal-markers.ts`) la quita si igual la copia.
 */
export function menuTraceText(details: unknown): string {
  const d = (details ?? {}) as { menu?: unknown; choice?: unknown }
  const menu = messageMenuSchema.safeParse(d.menu)
  if (menu.success && menu.data.options.length) {
    const list = menu.data.options.map((o) => o.title).join(' · ')
    return `\n[menú enviado con este mensaje (nota interna: el cliente lo vio como botones; no lo escribas): ${list}]`
  }
  const choice = d.choice as { title?: unknown; optionId?: unknown } | undefined
  if (choice && typeof choice.title === 'string' && typeof choice.optionId === 'string') {
    // Auditoría 2: la IA ve SIEMPRE lo que escribió el cliente (el contenido) + lo interpretado.
    return ` (eligió: ${choice.title}) [opción del menú ${choice.optionId}]`
  }
  return ''
}
