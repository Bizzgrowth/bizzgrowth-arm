import type { InboxItem, WhatsappProvider } from '@inmobiliaria/contracts'

/* Textos de la bandeja (ventana de 24 h, vía, vista previa y hora corta). */

export const PROVIDER_LABEL: Record<WhatsappProvider, string> = {
  evolution: 'vía QR',
  meta: 'vía API de Meta',
  twilio: 'vía Twilio',
}

const HOUR = 3600_000

/** "3 h", "45 min" hasta `iso` (nunca negativo). */
export function timeLeft(iso: string, now = Date.now()): string {
  const ms = Math.max(0, Date.parse(iso) - now)
  if (ms >= 48 * HOUR) return `${Math.round(ms / (24 * HOUR))} días`
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)} h`
  return `${Math.max(1, Math.round(ms / 60_000))} min`
}

export interface WindowCopy {
  tone: 'ok' | 'warn' | 'closed'
  title: string
  detail: string
}

/** Estado de la ventana para una persona que va a responder (§6.4). */
export function windowCopy(item: InboxItem, now = Date.now()): WindowCopy {
  const w = item.window
  const social = item.lead.channel !== 'whatsapp'
  if (w.action === 'reply') {
    const left = w.closesAt ? timeLeft(w.closesAt, now) : null
    if (social && w.state === 'closing') {
      return {
        tone: 'warn',
        title: 'Solo un asesor puede responder',
        detail: left ? `Pasaron 24 h; puedes escribir a mano ${left} más.` : 'Pasaron 24 h.',
      }
    }
    return {
      tone: w.state === 'closing' ? 'warn' : 'ok',
      title: 'Puedes escribir',
      detail: left ? `La ventana de 24 h se cierra en ${left}.` : 'Ventana abierta.',
    }
  }
  if (w.action === 'reopen_text') {
    return {
      tone: 'warn',
      title: 'Fuera de 24 h',
      detail: 'Puedes enviar UN mensaje para retomar; luego espera a que el cliente responda.',
    }
  }
  if (w.action === 'reopen_template') {
    return {
      tone: 'warn',
      title: 'Fuera de 24 h',
      detail: 'WhatsApp solo permite la plantilla de reapertura (una vez).',
    }
  }
  return {
    tone: 'closed',
    title: w.reopenSentAt ? 'Esperando respuesta del cliente' : 'No se puede escribir',
    detail: w.reopenSentAt
      ? 'Ya se envió el mensaje de reapertura. Podrás escribir cuando el cliente responda.'
      : social
        ? 'Pasaron más de 7 días desde su último mensaje: hay que esperar a que escriba.'
        : 'El cliente no ha escrito por este número: la conversación la empieza él.',
  }
}

/** Nombre visible del cliente. */
export function leadLabel(item: InboxItem): string {
  return (
    item.lead.name?.trim() || item.lead.channelHandle || item.lead.phone || 'Cliente sin nombre'
  )
}

const timeFmt = new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit' })
const dayFmt = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' })
const weekdayFmt = new Intl.DateTimeFormat('es-CO', { weekday: 'short' })

/** Hora corta de la lista (como WhatsApp): hoy → hora; ayer; esta semana → día; si no, fecha. */
export function listTime(iso: string, now = new Date()): string {
  const d = new Date(iso)
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (d.getTime() >= startToday) return timeFmt.format(d)
  if (d.getTime() >= startToday - 24 * HOUR) return 'Ayer'
  if (d.getTime() >= startToday - 6 * 24 * HOUR) {
    const w = weekdayFmt.format(d).replace('.', '')
    return w.charAt(0).toUpperCase() + w.slice(1)
  }
  return dayFmt.format(d).replace('.', '')
}
