import {
  type ChannelStatus,
  channelCreateSchema,
  channelUpdateSchema,
  connectSchema,
  normalizePhone,
  testMessageSchema,
  type WhatsappChannel,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, daysAgo, json, requireAdmin, uuid, v1 } from './shared-b'
import { fakeQr } from './whatsapp-qr'

const origin = typeof location === 'undefined' ? 'http://localhost:5180' : location.origin
const webhookUrl = (provider: string, id: string) =>
  `${origin}/api/webhooks/whatsapp/${provider}/${id}`

interface MockChannel extends WhatsappChannel {
  qrCode: string | null
  pairingCode: string | null
  /** Sondeos restantes antes de "conectar" (Evolution). */
  pollsLeft: number
}

const channels: MockChannel[] = [
  {
    id: '7a1d3c5e-2b4f-4d6a-8c1e-3f5a7b9d1c01',
    provider: 'evolution',
    name: 'WhatsApp principal',
    isDefault: true,
    status: 'connected',
    phoneNumber: '+573001234567',
    connectedAt: daysAgo(45),
    externalId: 'demo-principal',
    lastError: null,
    hasCredentials: true,
    webhookUrl: webhookUrl('evolution', '7a1d3c5e-2b4f-4d6a-8c1e-3f5a7b9d1c01'),
    providerConfigured: true,
    createdAt: daysAgo(60),
    updatedAt: daysAgo(45),
    qrCode: null,
    pairingCode: null,
    pollsLeft: 0,
  },
  {
    id: '8b2e4d6f-3c5a-4e7b-9d2f-4a6b8c0e2d02',
    provider: 'meta',
    name: 'Línea comercial (Meta)',
    isDefault: false,
    status: 'disconnected',
    phoneNumber: null,
    connectedAt: null,
    externalId: null,
    lastError: null,
    hasCredentials: false,
    webhookUrl: webhookUrl('meta', '8b2e4d6f-3c5a-4e7b-9d2f-4a6b8c0e2d02'),
    providerConfigured: true,
    createdAt: daysAgo(10),
    updatedAt: daysAgo(10),
    qrCode: null,
    pairingCode: null,
    pollsLeft: 0,
  },
]

const publicChannel = ({
  qrCode: _q,
  pairingCode: _p,
  pollsLeft: _l,
  ...c
}: MockChannel): WhatsappChannel => c
const statusOf = (c: MockChannel): ChannelStatus => ({
  id: c.id,
  status: c.status,
  qrCode: c.status === 'connecting' ? c.qrCode : null,
  pairingCode: c.status === 'connecting' ? c.pairingCode : null,
  phoneNumber: c.phoneNumber,
  connectedAt: c.connectedAt,
  lastError: c.lastError,
})
const find = (id: unknown) => channels.find((c) => c.id === String(id))
const touch = (c: MockChannel) => {
  c.updatedAt = new Date().toISOString()
}

export const whatsappHandlers: HttpHandler[] = [
  // Canales de mensajería (WhatsApp + Instagram/Messenger, sin conectar en los mocks).
  http.get(v1('/channels'), async () => {
    await delay(200)
    return json({
      items: channels.map((c) => ({
        ...publicChannel(c),
        channelType: 'whatsapp',
        accountHandle: null,
        sharedWebhookUrl: null,
      })),
    })
  }),

  http.get(v1('/whatsapp/channels'), async () => {
    await delay(240)
    return json({ items: channels.map(publicChannel) })
  }),

  http.post(v1('/whatsapp/channels'), async ({ request }) => {
    await delay(350)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = channelCreateSchema.safeParse(await request.json())
    if (!parsed.success)
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    const id = uuid()
    const now = new Date().toISOString()
    if (parsed.data.isDefault || channels.length === 0)
      for (const c of channels) c.isDefault = false
    const ch: MockChannel = {
      id,
      provider: parsed.data.provider,
      name: parsed.data.name,
      isDefault: parsed.data.isDefault || channels.length === 0,
      status: 'disconnected',
      phoneNumber: null,
      connectedAt: null,
      externalId: null,
      lastError: null,
      hasCredentials: false,
      webhookUrl: webhookUrl(parsed.data.provider, id),
      providerConfigured: true,
      createdAt: now,
      updatedAt: now,
      qrCode: null,
      pairingCode: null,
      pollsLeft: 0,
    }
    channels.push(ch)
    return json(publicChannel(ch), 201)
  }),

  http.patch(v1('/whatsapp/channels/:id'), async ({ params, request }) => {
    await delay(300)
    const denied = requireAdmin()
    if (denied) return denied
    const ch = find(params.id)
    if (!ch) return apiError(404, 'NOT_FOUND', 'Canal no encontrado')
    const parsed = channelUpdateSchema.safeParse(await request.json())
    if (!parsed.success)
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    if (parsed.data.isDefault) for (const c of channels) c.isDefault = c.id === ch.id
    if (parsed.data.name) ch.name = parsed.data.name
    touch(ch)
    return json(publicChannel(ch))
  }),

  http.delete(v1('/whatsapp/channels/:id'), async ({ params }) => {
    await delay(350)
    const denied = requireAdmin()
    if (denied) return denied
    const i = channels.findIndex((c) => c.id === String(params.id))
    if (i < 0) return apiError(404, 'NOT_FOUND', 'Canal no encontrado')
    const [removed] = channels.splice(i, 1)
    if (removed?.isDefault && channels[0]) channels[0].isDefault = true
    return json({ id: String(params.id), deleted: true as const })
  }),

  http.post(v1('/whatsapp/channels/:id/connect'), async ({ params, request }) => {
    await delay(900)
    const denied = requireAdmin()
    if (denied) return denied
    const ch = find(params.id)
    if (!ch) return apiError(404, 'NOT_FOUND', 'Canal no encontrado')
    const parsed = connectSchema.safeParse(await request.json())
    if (!parsed.success)
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    const input = parsed.data
    if (input.provider !== ch.provider) {
      return apiError(400, 'VALIDATION_ERROR', 'El proveedor no coincide con el del canal')
    }
    let verifyToken: string | null = null
    if (input.provider === 'evolution') {
      ch.status = 'connecting'
      ch.qrCode = fakeQr(Date.now() % 100000)
      ch.pairingCode = input.pairingPhone ? 'WZ7K-4QPA' : null
      ch.pollsLeft = 3
      ch.externalId = `demo-${ch.id.slice(0, 8)}`
      ch.lastError = null
    } else if (input.provider === 'meta') {
      ch.status = 'connected'
      ch.phoneNumber = '+576045551234'
      ch.connectedAt = new Date().toISOString()
      ch.externalId = input.phoneNumberId
      ch.hasCredentials = true
      ch.lastError = null
      verifyToken = input.verifyToken ? null : `vt_${uuid().replaceAll('-', '').slice(0, 24)}`
    } else {
      ch.status = 'connected'
      ch.phoneNumber = input.fromNumber
      ch.connectedAt = new Date().toISOString()
      ch.externalId = input.fromNumber
      ch.hasCredentials = true
      ch.lastError = null
    }
    touch(ch)
    return json({ ...statusOf(ch), verifyToken, webhookUrl: ch.webhookUrl })
  }),

  http.get(v1('/whatsapp/channels/:id/status'), async ({ params }) => {
    await delay(200)
    const ch = find(params.id)
    if (!ch) return apiError(404, 'NOT_FOUND', 'Canal no encontrado')
    if (ch.status === 'connecting') {
      ch.pollsLeft -= 1
      if (ch.pollsLeft <= 0) {
        ch.status = 'connected'
        ch.phoneNumber = '+573005550199'
        ch.connectedAt = new Date().toISOString()
        ch.hasCredentials = true
        touch(ch)
      } else {
        ch.qrCode = fakeQr(Date.now() % 100000)
      }
    }
    return json(statusOf(ch))
  }),

  http.post(v1('/whatsapp/channels/:id/disconnect'), async ({ params }) => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    const ch = find(params.id)
    if (!ch) return apiError(404, 'NOT_FOUND', 'Canal no encontrado')
    ch.status = 'disconnected'
    ch.phoneNumber = null
    ch.connectedAt = null
    ch.qrCode = null
    touch(ch)
    return json(statusOf(ch))
  }),

  http.post(v1('/whatsapp/channels/:id/test'), async ({ params, request }) => {
    await delay(800)
    const denied = requireAdmin()
    if (denied) return denied
    const ch = find(params.id)
    if (!ch) return apiError(404, 'NOT_FOUND', 'Canal no encontrado')
    if (ch.status !== 'connected') {
      return apiError(409, 'INVALID_STATE', 'El canal no está conectado')
    }
    const parsed = testMessageSchema.safeParse(await request.json())
    if (!parsed.success || !normalizePhone(parsed.data.to)) {
      return apiError(400, 'VALIDATION_ERROR', 'Número de destino inválido')
    }
    return json({ sent: true as const, messageId: `wamid.${uuid().replaceAll('-', '')}` })
  }),
]
