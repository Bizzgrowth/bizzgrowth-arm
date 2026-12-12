import type { InboxSpam } from '@inmobiliaria/contracts'
import { conversations, leads, messages, nowIso } from './crm-seed'

/*
 * Mock del SPAM de la Bandeja: dos chats que el Empleado IA dejó de atender (un premio con
 * enlace acortado que marcó el filtro y una agencia que le ofrece marketing a la inmobiliaria,
 * que marcó la IA). Su historial se reemplaza por el mensaje de spam y la nota interna.
 */

export const spamMarks = new Map<string, InboxSpam>()

const DEMO: { text: string; spam: Omit<InboxSpam, 'at'> }[] = [
  {
    text: '🎉 FELICIDADES!! Ganaste un premio de $5.000.000 en nuestro sorteo. Reclama tu premio aquí 👉 bit.ly/premio-col',
    spam: {
      category: 'scam',
      detail: 'enlace acortado que esconde el destino (bit.ly), premio o sorteo',
      source: 'detector',
    },
  },
  {
    text: 'Buenas tardes, te escribe Laura de Impulso Digital. Ofrecemos marketing digital y SEO para inmobiliarias: aumenta tus ventas. ¿Agendamos una reunión para presentarte la propuesta?',
    spam: {
      category: 'company_bot',
      detail: 'agencia que le ofrece marketing digital y SEO a la inmobiliaria',
      source: 'agent',
    },
  },
]

/** Marca como spam las conversaciones dadas (una por cada ejemplo). */
export function seedSpam(convIds: string[]) {
  DEMO.forEach((demo, n) => {
    const id = convIds[n]
    const conv = conversations.find((c) => c.id === id)
    if (!conv || !id) return
    const own = messages.filter((m) => m.conversationId === id)
    const first = own[0]
    if (!first) return
    for (const m of own.slice(1)) messages.splice(messages.indexOf(m), 1)
    const at = new Date(Date.now() - (n + 1) * 47 * 60_000).toISOString()
    Object.assign(first, { content: demo.text, role: 'user', createdAt: at })
    messages.push({
      ...first,
      id: `${first.id.slice(0, -4)}5a${n}0`,
      role: 'system',
      content:
        '🚫 Nota interna (no se envió al cliente). Lo marqué como spam: ya no le responde y no cuenta como cliente. Si es un cliente real, toca «No es spam».',
      createdAt: new Date(Date.parse(at) + 2000).toISOString(),
    })
    conv.lastMessageAt = at
    conv.botPaused = true
    conv.botPausedReason = 'spam'
    conv.botPausedAt = at
    const lead = leads.find((l) => l.id === conv.leadId)
    if (lead) lead.name = null
    spamMarks.set(id, { ...demo.spam, at })
  })
}

export const spamOf = (convId: string, reason: string | null): InboxSpam | null =>
  reason === 'spam' ? (spamMarks.get(convId) ?? null) : null

export const clearSpamMark = (convId: string) => {
  spamMarks.delete(convId)
  return nowIso()
}
