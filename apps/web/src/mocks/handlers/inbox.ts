import type { InboxItem, Message, WhatsappNumber } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import {
  conversations,
  errorJson,
  iso,
  leads,
  messages,
  normalize,
  notFound,
  nowIso,
  okJson,
} from './crm-seed'
import { DAY, HOUR } from './crm-seed/core'
import { mockAvatarUrl, mockHasPhoto } from './inbox-avatars'
import { clearSpamMark, seedSpam, spamOf } from './inbox-spam'
import * as st from './inbox-state'
import { mockSessionUser, requireWriter, v1 } from './shared-b'

/*
 * Mock de la bandeja sobre los leads, conversaciones y mensajes de demostración: la fila se
 * arma EN VIVO (una respuesta enviada por el mock de leads cambia la vista previa). Variedad para
 * revisar la pantalla: Instagram y Messenger, una por Meta fuera de 24 h (plantilla), una por QR
 * fuera de 24 h (un mensaje) y una esperando respuesta tras la reapertura.
 */

const NUMBER_ID = '00000000-0000-4000-8000-00000000a001'
const ROUTE_ID = '00000000-0000-4000-8000-00000000a002'

const numbers: WhatsappNumber[] = [
  {
    id: NUMBER_ID,
    name: 'Línea principal',
    phoneE164: '+573005550101',
    isDefault: true,
    state: 'connected',
    archivedAt: null,
    activeRouteId: ROUTE_ID,
    routeChoiceNeeded: false,
    testMode: false,
    testContacts: [],
    warmupUntil: null,
    switchedAt: null,
    lastError: null,
    routes: [],
    createdAt: iso(-60 * DAY),
    updatedAt: iso(-2 * DAY),
  },
]

type Override = Partial<Pick<InboxItem, 'window'>> & {
  channel?: InboxItem['lead']['channel']
  handle?: string
  provider?: 'evolution' | 'meta'
  hoursAgo?: number
}

/** Variedad por posición del lead en la semilla. */
export const OVERRIDES: Record<number, Override> = {
  2: { channel: 'instagram', handle: '@sofi.home' },
  4: { channel: 'messenger' },
  7: {
    provider: 'meta',
    hoursAgo: 30,
    window: { state: 'closed', closesAt: null, action: 'reopen_template', reopenSentAt: null },
  },
  8: {
    hoursAgo: 52,
    window: { state: 'closed', closesAt: null, action: 'reopen_text', reopenSentAt: null },
  },
  10: {
    provider: 'meta',
    hoursAgo: 75,
    window: { state: 'closed', closesAt: null, action: 'wait', reopenSentAt: iso(-20 * HOUR) },
  },
}

export const read = new Set<string>()
const taken = new Map<string, { id: string; name: string }>()

const lastOf = (convId: string, role?: Message['role']) => {
  let hit: Message | undefined
  for (const m of messages) {
    if (m.conversationId !== convId || (role && m.role !== role)) continue
    if (!hit || m.createdAt > hit.createdAt) hit = m
  }
  return hit
}

/** Horas del último mensaje del cliente si es lo último del chat (sin notas); si no, null. */
function lastCustomerHours(convId: string): number | null {
  let last: Message | undefined
  for (const m of messages) {
    if (m.conversationId !== convId || m.role === 'system') continue
    if (!last || m.createdAt > last.createdAt) last = m
  }
  if (last?.role !== 'user') return null
  return Math.max(0, Math.round((Date.now() - Date.parse(last.createdAt)) / 3_600_000))
}

export function itemOf(convId: string): InboxItem | null {
  const conv = conversations.find((c) => c.id === convId)
  const idx = conv ? leads.findIndex((l) => l.id === conv.leadId) : -1
  const lead = leads[idx]
  if (!conv || !lead) return null
  const o = OVERRIDES[idx] ?? {}
  const last = lastOf(conv.id)
  const lastUser = lastOf(conv.id, 'user')
  const shift = o.hoursAgo ? o.hoursAgo * HOUR : 0
  const at = last ? new Date(Date.parse(last.createdAt) - shift).toISOString() : null
  const userAt = lastUser ? Date.parse(lastUser.createdAt) - shift : null
  const closesAt = userAt ? new Date(userAt + DAY).toISOString() : null
  const left = userAt ? userAt + DAY - Date.now() : 0
  const channel = o.channel ?? lead.channel
  return {
    conversationId: conv.id,
    lead: {
      id: lead.id,
      name: lead.name,
      // La API real enmascara por rol (FIELD_POLICY); el mock imita a solo lectura.
      phone:
        mockSessionUser()?.role === 'read_only' && lead.phone
          ? `+57••••••${lead.phone.slice(-2)}`
          : lead.phone,
      channelHandle: o.handle ?? null,
      channel,
      assignedTo: lead.assignedTo,
      isContact: st.contactLeads.has(lead.id),
      // Foto de perfil guardada (retrato SVG generado; solo lectura no la recibe).
      avatarUrl: mockHasPhoto(idx, channel, o.provider) ? mockAvatarUrl(conv.id) : null,
    },
    lastMessage:
      last && at
        ? {
            preview: last.content.slice(0, 140),
            role: last.role,
            at,
            deliveryStatus: last.role === 'assistant' ? 'read' : null,
          }
        : null,
    unread: st.markedUnread.has(conv.id) || (!read.has(conv.id) && last?.role === 'user'),
    botPaused: conv.botPaused,
    botPausedReason: conv.botPausedReason,
    escalated: conv.status === 'escalated',
    takenBy: taken.get(conv.id) ?? null,
    window: o.window ?? {
      state: left <= 0 ? 'closed' : left <= 2 * HOUR ? 'closing' : 'open',
      closesAt: left > 0 ? closesAt : null,
      action: left > 0 ? 'reply' : 'reopen_text',
      reopenSentAt: null,
    },
    status: conv.status,
    route:
      channel === 'whatsapp' ? { numberId: NUMBER_ID, provider: o.provider ?? 'evolution' } : null,
    pinned: st.pinned.has(conv.id),
    archived: st.archived.has(conv.id),
    blocked: st.blocked.has(conv.id),
    labels: st.labelsOf(conv.id),
    startedByAdvisor: st.startedByAdvisor.has(conv.id),
    spam: spamOf(conv.id, conv.botPausedReason),
  }
}

/** Variedad inicial (etiquetas, un fijado y un bloqueado). */
let seeded = false
function seedTools(items: InboxItem[]) {
  if (seeded || items.length < 6) return
  seeded = true
  // Sin archivados de entrada: la lista inicial muestra todo (pruebas y demo).
  const [a, b, c, d, , f] = items
  if (a) st.chatLabels.set(a.conversationId, [st.labels[0]?.id ?? '', st.labels[1]?.id ?? ''])
  if (b) st.chatLabels.set(b.conversationId, [st.labels[2]?.id ?? ''])
  if (c) st.pinned.set(c.conversationId, nowIso())
  if (d) st.chatLabels.set(d.conversationId, [st.labels[4]?.id ?? ''])
  // Un chat cerrado por inactividad que SIGUE en la lista (con su marca «Cerrada»).
  const closed = conversations.find(
    (x) => x.id === items.find((i, n) => n > 5 && !i.escalated && !i.botPaused)?.conversationId,
  )
  if (closed) {
    closed.status = 'closed'
    closed.endedAt = nowIso()
  }
  if (f) st.blocked.set(f.conversationId, { at: nowIso(), reason: 'Mensajes repetidos' })
  // Dos chats en «Spam» (premio con enlace acortado y una agencia de marketing).
  // Los más viejos sin variante propia (OVERRIDES): no tocan los chats que usan otras pruebas.
  const plain = items.filter(
    (i) =>
      !i.escalated &&
      !i.botPaused &&
      i.lead.channel === 'whatsapp' &&
      !OVERRIDES[leads.findIndex((l) => l.id === i.lead.id)],
  )
  seedSpam(plain.slice(-2).map((i) => i.conversationId))
}

/** Conversación vigente del contacto (la de su último mensaje), como la API. */
export function latestOfLead(convId: string): string {
  const lead = conversations.find((c) => c.id === convId)?.leadId
  const mine = conversations
    .filter((c) => c.leadId === lead && !st.deleted.has(c.id) && c.lastMessageAt)
    .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''))
  return mine[0]?.id ?? convId
}

export function allItems(): InboxItem[] {
  const seen = new Set<string>()
  const out = conversations
    .filter((c) => !st.deleted.has(c.id))
    .map((c) => itemOf(c.id))
    .filter((i): i is InboxItem => !!i && !!i.lastMessage)
    .sort((a, b) => (b.lastMessage?.at ?? '').localeCompare(a.lastMessage?.at ?? ''))
    // Una fila por contacto (la más reciente).
    .filter((i) => !seen.has(i.lead.id) && !!seen.add(i.lead.id))
  if (!seeded) {
    seedTools(out)
    return allItems()
  }
  return out
}

function filtered(url: URL): InboxItem[] {
  const p = url.searchParams
  const me = mockSessionUser()
  const q = normalize(p.get('q') ?? '')
  return allItems().filter((i) => {
    if (p.get('status') === 'closed' && i.status !== 'closed') return false
    if (p.get('status') === 'open' && i.status === 'closed') return false
    if (p.get('channel') && i.lead.channel !== p.get('channel')) return false
    if (p.get('numberId') && i.route?.numberId !== p.get('numberId')) return false
    if (p.get('unread') === 'true' && !i.unread) return false
    if (p.get('escalated') === 'true' && !i.escalated) return false
    if (p.get('bot') === 'paused' && !i.botPaused) return false
    if (p.get('mine') === 'true' && i.takenBy?.id !== me?.id) return false
    if (q && !normalize(`${i.lead.name ?? ''} ${i.lead.phone ?? ''}`).includes(q)) return false
    if (p.get('archived') === 'true' ? !i.archived : i.archived && !q) return false
    if (p.get('blocked') === 'true' && !i.blocked) return false
    if (p.get('contacts') === 'true' && !i.lead.isContact) return false
    // «Spam» solo con su filtro (también al buscar y en archivados o bloqueados).
    const browsing = q || p.get('archived') === 'true' || p.get('blocked') === 'true'
    if (p.get('spam') === 'true' ? !i.spam : i.spam && !browsing) return false
    if (p.get('labelId') && !i.labels.some((l) => l.id === p.get('labelId'))) return false
    return true
  })
}

const cap = (n: number) => Math.min(99, n)

export const inboxHandlers: HttpHandler[] = [
  http.get(v1('/inbox'), async ({ request }) => {
    await delay(220)
    const url = new URL(request.url)
    const limit = Math.min(100, Number(url.searchParams.get('limit') ?? 30) || 30)
    const start = Number(atob(url.searchParams.get('cursor') ?? '') || 0) || 0
    const split = url.searchParams.get('archived') !== 'true'
    const list = filtered(url)
    const all = split ? list.filter((i) => !i.pinned) : list
    const items = all.slice(start, start + limit)
    const next = start + limit < all.length ? btoa(String(start + limit)) : null
    const pinnedItems = split && !start ? list.filter((i) => i.pinned).slice(0, 3) : []
    return okJson({ items, nextCursor: next, pinned: pinnedItems })
  }),

  http.get(v1('/inbox/counts'), async ({ request }) => {
    await delay(120)
    const url = new URL(request.url)
    const me = mockSessionUser()
    const scope = new URL(url.origin + url.pathname)
    for (const k of ['channel', 'numberId']) {
      const v = url.searchParams.get(k)
      if (v) scope.searchParams.set(k, v)
    }
    const open = filtered(scope)
    const withArchived = allItems()
    return okJson({
      archived: cap(withArchived.filter((i) => i.archived).length),
      blocked: cap(withArchived.filter((i) => i.blocked).length),
      all: cap(open.length),
      unread: cap(open.filter((i) => i.unread).length),
      mine: cap(open.filter((i) => i.takenBy?.id === me?.id).length),
      escalated: cap(open.filter((i) => i.escalated).length),
      paused: cap(open.filter((i) => i.botPaused).length),
      contacts: cap(open.filter((i) => i.lead.isContact).length),
      spam: cap(withArchived.filter((i) => i.spam).length),
    })
  }),

  http.get(v1('/inbox/:id'), async ({ params }) => {
    await delay(120)
    // Como la API: un chat eliminado responde el 404 genérico.
    const id = String(params.id)
    const item = st.deleted.has(id) ? null : itemOf(latestOfLead(id))
    return item ? okJson(item) : notFound('Conversación')
  }),

  http.post(v1('/conversations/:id/read'), async ({ params }) => {
    const id = String(params.id)
    if (!itemOf(id)) return notFound('Conversación')
    read.add(id)
    return okJson({ conversationId: id, lastReadAt: nowIso() })
  }),

  http.post(v1('/conversations/:id/take'), async ({ params }) => {
    await delay(250)
    const denied = requireWriter()
    if (denied) return denied
    const id = String(params.id)
    const conv = conversations.find((c) => c.id === id)
    const me = mockSessionUser()
    if (!conv || !me) return notFound('Conversación')
    taken.set(id, { id: me.id, name: me.name })
    conv.botPaused = true
    conv.botPausedReason = 'taken'
    conv.botPausedAt = nowIso()
    return okJson(itemOf(id))
  }),

  http.post(v1('/conversations/:id/release'), async ({ params }) => {
    await delay(250)
    const denied = requireWriter()
    if (denied) return denied
    const id = String(params.id)
    const conv = conversations.find((c) => c.id === id)
    if (!conv) return notFound('Conversación')
    const wasPaused = conv.botPaused
    taken.delete(id)
    conv.botPaused = false
    conv.botPausedReason = null
    conv.botPausedAt = null
    // Qué hará el Empleado IA con lo pendiente (aquí: lo último del cliente, sin más reglas).
    const lastUser = wasPaused ? lastCustomerHours(id) : null
    const assistantResume =
      lastUser === null
        ? { action: 'none' as const, reason: 'answered' as const, hours: null }
        : lastUser >= 24
          ? { action: 'stale' as const, reason: null, hours: lastUser }
          : { action: 'reply' as const, reason: null, hours: lastUser }
    return okJson({ ...itemOf(id), assistantResume })
  }),

  // «No es spam»: reactiva al Empleado IA (como soltar) y quita la marca.
  http.post(v1('/conversations/:id/not-spam'), async ({ params }) => {
    await delay(350)
    const denied = requireWriter()
    if (denied) return denied
    const id = String(params.id)
    const conv = conversations.find((c) => c.id === id)
    if (!conv) return notFound('Conversación')
    if (conv.botPausedReason !== 'spam') {
      return errorJson(409, 'CONFLICT', 'Esta conversación no está marcada como spam')
    }
    conv.botPaused = false
    conv.botPausedReason = null
    conv.botPausedAt = null
    clearSpamMark(id)
    return okJson({ ...itemOf(id), assistantResume: { action: 'reply', reason: null, hours: 0 } })
  }),

  // «Responder con IA»: el mock siempre contesta (quita la traza «no respondió»).
  http.post(v1('/conversations/:id/ai-reply'), async ({ params }) => {
    await delay(700)
    const denied = requireWriter()
    if (denied) return denied
    const id = String(params.id)
    const conv = conversations.find((c) => c.id === id)
    if (!conv) return notFound('Conversación')
    const last = messages
      .filter((m) => m.conversationId === id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .at(-1)
    if (last?.role !== 'user') {
      return errorJson(
        409,
        'AI_REPLY_UNAVAILABLE',
        'La conversación ya tiene respuesta: no hay nada pendiente del cliente.',
      )
    }
    last.assistantTrace = null
    // Cada mensaje que sale al cliente es su propia fila (aquí, una respuesta en 2 partes).
    const parts = [
      'Hola, con gusto te ayudo con tu búsqueda.',
      '¿Qué zona y presupuesto tienes en mente?',
    ]
    for (const [i, content] of parts.entries()) {
      messages.push({
        id: crypto.randomUUID(),
        conversationId: id,
        role: 'assistant',
        content,
        whatsappMessageId: null,
        tokensUsed: 0,
        createdAt: new Date(Date.now() + i).toISOString(),
        senderUserId: null,
        deliveryStatus: 'sent',
      } as Message)
    }
    return okJson({ status: 'replied', reason: null })
  }),

  http.post(v1('/conversations/:id/template'), async ({ params }) => {
    await delay(400)
    const denied = requireWriter()
    if (denied) return denied
    const id = String(params.id)
    const conv = conversations.find((c) => c.id === id)
    const idx = conv ? leads.findIndex((l) => l.id === conv.leadId) : -1
    const o = OVERRIDES[idx]
    if (!conv) return notFound('Conversación')
    if (!o?.window || o.window.action === 'wait') {
      return errorJson(409, 'WINDOW_CLOSED', 'Espera a que el cliente responda.', {
        action: 'wait',
        closesAt: null,
      })
    }
    const lead = leads[idx]
    const message: Message = {
      id: crypto.randomUUID(),
      conversationId: id,
      role: 'assistant',
      content: `Hola ${lead?.name?.split(' ')[0] ?? 'de nuevo'}, te escribe ${mockSessionUser()?.name.split(' ')[0] ?? 'tu asesor'} de Inmobiliaria Demo sobre tu consulta. ¿Quieres que sigamos con la información que pediste?`,
      whatsappMessageId: null,
      tokensUsed: 0,
      createdAt: nowIso(),
    }
    messages.push(message)
    o.window = { state: 'closed', closesAt: null, action: 'wait', reopenSentAt: nowIso() }
    return okJson({ sent: true, message }, 201)
  }),

  http.get(v1('/whatsapp/numbers'), async () => {
    await delay(150)
    return okJson({ items: numbers })
  }),
]
