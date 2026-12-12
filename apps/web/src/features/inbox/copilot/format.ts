import type { CopilotHistoryChat } from '@inmobiliaria/contracts'
import { APP_TIMEZONE } from '@/features/properties/format'

/* Fechas y textos cortos del historial del copiloto (lista e hilo). */

export const timeFmt = new Intl.DateTimeFormat('es-CO', {
  timeZone: APP_TIMEZONE,
  hour: 'numeric',
  minute: '2-digit',
})
export const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE })
export const dayFmt = new Intl.DateTimeFormat('es-CO', {
  timeZone: APP_TIMEZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Última línea de la lista con su tipo («📷 Foto», «🎙️ Nota de voz»), como en WhatsApp. */
export function chatPreview(c: CopilotHistoryChat): string {
  if (c.lastFrom === 'ignored') return 'Intento ignorado (persona no autorizada)'
  const kind =
    c.lastKind === 'voice'
      ? '🎙️ Nota de voz'
      : c.lastKind === 'image'
        ? '📷 Foto'
        : c.lastKind === 'document'
          ? '📄 Documento'
          : c.lastKind === 'video'
            ? '🎬 Video'
            : null
  const text =
    kind && c.lastKind !== 'voice' && c.lastText
      ? `${kind}: ${c.lastText}`
      : (kind ?? c.lastText ?? '📷 Foto')
  return c.lastFrom === 'copilot' ? `Copiloto: ${text}` : text
}
