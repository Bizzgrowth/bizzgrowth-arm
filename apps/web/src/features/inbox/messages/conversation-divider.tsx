import type { Message, MessagePage, ThreadConversation } from '@inmobiliaria/contracts'
import { APP_TIMEZONE } from '@/features/properties/format'

/*
 * UN CHAT POR PERSONA: el hilo de un contacto une sus conversaciones (la cerrada del 29 y la
 * nueva del 30) y entre ellas va un separador discreto «Conversación cerrada el 29 nov · Nueva
 * conversación · 30 nov», como el aviso de cifrado o de cambio de número de WhatsApp: informa sin
 * cortar la lectura. Las conversaciones vienen en cada página (`conversations`, `thread=contact`).
 */

const dateFmt = new Intl.DateTimeFormat('es-CO', {
  timeZone: APP_TIMEZONE,
  day: 'numeric',
  month: 'short',
})
const yearFmt = new Intl.DateTimeFormat('es-CO', { timeZone: APP_TIMEZONE, year: 'numeric' })

/** «29 nov» (con el año si no es el actual). Sin el punto de la abreviatura. */
export function shortDate(iso: string, now = new Date()): string {
  const d = new Date(iso)
  // Por partes: según el motor sale «29 nov» o «29 de nov»; siempre «29 nov», sin punto.
  const parts = dateFmt.formatToParts(d)
  const part = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const base = `${part('day')} ${part('month').replace(/\./g, '')}`
  return yearFmt.format(d) === yearFmt.format(now) ? base : `${base} ${yearFmt.format(d)}`
}

/** Conversaciones del hilo (de todas las páginas cargadas), por id. */
export function threadConversations(pages: readonly MessagePage[] | undefined) {
  const out = new Map<string, ThreadConversation>()
  for (const p of pages ?? []) for (const c of p.conversations ?? []) out.set(c.id, c)
  return out
}

export interface DividerText {
  closed: string
  opened: string
}

/** Textos del separador entre el último mensaje de una conversación y el primero de la siguiente. */
export function dividerText(
  prevMsg: Pick<Message, 'createdAt'>,
  prev: ThreadConversation | undefined,
  nextMsg: Pick<Message, 'createdAt'>,
  now = new Date(),
): DividerText {
  const closedAt = prev?.endedAt ?? prevMsg.createdAt
  return {
    closed:
      prev?.status === 'closed'
        ? `Conversación cerrada el ${shortDate(closedAt, now)}`
        : `Conversación anterior · hasta el ${shortDate(prevMsg.createdAt, now)}`,
    opened: `Nueva conversación · ${shortDate(nextMsg.createdAt, now)}`,
  }
}

export function ConversationDivider({ text }: { text: DividerText }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: separador con texto (un <hr> no admite contenido)
    <div
      role="separator"
      aria-label={`${text.closed}. ${text.opened}`}
      data-conversation-divider
      className="flex items-center gap-3 py-3 text-muted-foreground"
    >
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
      <span className="grid max-w-[80%] justify-items-center gap-0.5 rounded-xl border border-dashed bg-card/80 px-3 py-1.5 text-center text-[0.6875rem] leading-tight shadow-xs">
        <span>{text.closed}</span>
        <span className="font-medium text-foreground/80">{text.opened}</span>
      </span>
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
    </div>
  )
}
