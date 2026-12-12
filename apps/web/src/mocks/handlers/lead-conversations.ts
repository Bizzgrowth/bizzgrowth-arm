import { type Message, sendMessageSchema, type WhatsappChannel } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import {
  compare,
  conversations,
  errorJson,
  iso,
  leads,
  messages,
  mockId,
  notFound,
  nowIso,
  okJson,
} from './crm-seed'
import { mockChannelDown } from './whatsapp-numbers'

/* Mensajes de una conversación y canales (separados de `leads.ts` por tamaño). */

const v1 = (path: string) => `${API_BASE}/v1${path}`

const channel: WhatsappChannel = {
  id: mockId(),
  provider: 'evolution',
  name: 'WhatsApp principal',
  isDefault: true,
  status: 'connected',
  phoneNumber: '+573001234567',
  connectedAt: iso(-30 * 86_400_000),
  externalId: 'inmobiliaria-demo',
  lastError: null,
  hasCredentials: true,
  webhookUrl: '/webhooks/whatsapp/evolution',
  providerConfigured: true,
  createdAt: iso(-60 * 86_400_000),
  updatedAt: iso(-86_400_000),
}

export const leadConversationHandlers: HttpHandler[] = [
  http.get(v1('/conversations/:id/messages'), async ({ params, request }) => {
    await delay(300)
    const url = new URL(request.url)
    const before = url.searchParams.get('before')
    const limit = Math.min(200, Number(url.searchParams.get('limit') ?? 50) || 50)
    // `thread=contact` = esta conversación y las anteriores del mismo lead.
    const self = conversations.find((c) => c.id === params.id)
    const thread =
      url.searchParams.get('thread') === 'contact' && self
        ? conversations
            .filter(
              (c) =>
                c.leadId === self.leadId &&
                (c.id === self.id || (c.lastMessageAt ?? '') <= (self.lastMessageAt ?? '')),
            )
            .sort((a, b) => compare(a.lastMessageAt ?? '', b.lastMessageAt ?? ''))
        : null
    const ids = new Set(thread ? thread.map((c) => c.id) : [String(params.id)])
    const all = messages
      .filter((m) => ids.has(m.conversationId) && (!before || m.createdAt < before))
      .sort((a, b) => compare(a.createdAt, b.createdAt))
    const items = all.slice(-limit)
    const hasMore = all.length > items.length
    const nextBefore = hasMore ? (items[0]?.createdAt ?? null) : null
    if (!thread) return okJson({ items, nextBefore })
    const conversationsOut = thread.map((c) => ({
      id: c.id,
      status: c.status,
      startedAt: c.startedAt,
      endedAt: c.endedAt,
    }))
    return okJson({ items, nextBefore, conversations: conversationsOut })
  }),

  http.post(v1('/conversations/:id/messages'), async ({ params, request }) => {
    await delay(500)
    const conv = conversations.find((c) => c.id === params.id)
    if (!conv) return notFound('Conversación')
    const parsed = sendMessageSchema.safeParse(await request.json())
    if (!parsed.success) return errorJson(400, 'VALIDATION_ERROR', 'Escribe un mensaje')
    const msg: Message = {
      id: mockId(),
      conversationId: conv.id,
      role: 'assistant',
      content: parsed.data.content,
      whatsappMessageId: `wamid.${mockId().slice(-8)}`,
      tokensUsed: 0,
      createdAt: nowIso(),
    }
    messages.push(msg)
    conv.messageCount += 1
    conv.lastMessageAt = msg.createdAt
    if (parsed.data.pauseBot) {
      conv.botPaused = true
      conv.botPausedAt = nowIso()
      conv.botPausedReason = 'manual'
    }
    const l = leads.find((x) => x.id === conv.leadId)
    if (l) l.lastContactAt = msg.createdAt
    return okJson(msg, 201)
  }),

  http.get(v1('/whatsapp/channels'), async () => {
    await delay(150)
    return okJson({ items: [channel] })
  }),
  http.get(v1('/channels'), async () => {
    await delay(150)
    return okJson({
      items: [
        { ...channel, channelType: 'whatsapp', accountHandle: null, sharedWebhookUrl: null },
        // Instagram caído (solo con `localStorage.mockCanalCaido = '1'`).
        ...(mockChannelDown() ? [instagramDown()] : []),
      ],
    })
  }),
]

const instagramDown = () => ({
  ...channel,
  id: '9c3f5e7a-4d6b-4f8c-8e3a-5b7c9d1f3e03',
  channelType: 'instagram',
  provider: 'instagram',
  name: 'Instagram',
  isDefault: false,
  status: 'error',
  phoneNumber: null,
  accountHandle: '@inmobiliaria_demo',
  externalId: '17841400000000000',
  lastError: 'El acceso de Instagram venció.',
  sharedWebhookUrl: null,
  token: { expiresAt: null, refreshedAt: null, refreshError: null },
  downSince: new Date(Date.now() - 40 * 60_000).toISOString(),
})
