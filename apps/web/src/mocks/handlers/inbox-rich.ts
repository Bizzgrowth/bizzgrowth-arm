import {
  editMessageSchema,
  forwardInputSchema,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type Message,
  type MessageMedia,
  reactionInputSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { conversations, leads, messages, notFound, nowIso, okJson } from './crm-seed'
import { mockId } from './crm-seed/core'
import { PDF, tone, WAVE } from './inbox-rich-media'
import { mockSessionUser, requireWriter, v1 } from './shared-b'

/*
 * Mock de la Bandeja rica: la conversación del primer lead trae un ejemplo de CADA burbuja
 * (foto, álbum, sticker, nota de voz, audio, video, documento, ubicación, contacto, enlace, cita,
 * reacciones, editado, eliminado y destacado) y las acciones responden como la API. El audio
 * (tono) y el PDF se generan aquí: sin archivos con derechos.
 */

/** Foto de ejemplo (la del portal, de licencia libre): `name` distingue una de otra (va como parámetro de la URL). */
const IMG = (name: string, size: 480 | 1024) =>
  `/img/portal/hero-bogota-${size === 480 ? 640 : 1280}.webp?foto=${name}`

const media = (over: Partial<MessageMedia> & { url: string; mime: string }): MessageMedia => ({
  size: null,
  name: null,
  width: null,
  height: null,
  durationMs: null,
  previewUrl: null,
  thumbUrl: null,
  posterUrl: null,
  playUrl: null,
  waveform: null,
  animated: false,
  voice: false,
  caption: null,
  transcript: null,
  status: 'ready',
  ...over,
})

const rev = (
  action: 'edit' | 'delete' | 'hide' | 'restore',
  by: 'customer' | 'team',
  content: string,
  at: string,
  via: 'customer' | 'phone' | 'crm' = by === 'customer' ? 'customer' : 'crm',
) => ({
  id: mockId(),
  content,
  action,
  by,
  via,
  userId: null,
  userName: via === 'crm' ? (mockSessionUser()?.name ?? null) : null,
  at,
})

function seed() {
  const lead = leads[0]
  const conv = conversations.find((c) => c.leadId === lead?.id)
  if (!conv) return
  const t0 = Date.now() - 50 * 60_000
  let k = 0
  const push = (m: Partial<Message> & { role: Message['role']; content: string }) => {
    const msg: Message = {
      id: mockId(),
      conversationId: conv.id,
      whatsappMessageId: `wamid.mock${k}`,
      tokensUsed: 0,
      createdAt: new Date(t0 + k++ * 90_000).toISOString(),
      reactions: [],
      ...m,
    }
    messages.push(msg)
    return msg
  }
  const first = push({
    role: 'user',
    content: 'Hola 👋 les mando fotos del apartamento que quiero vender',
    kind: 'text',
  })
  push({
    role: 'user',
    content: '[Foto]',
    kind: 'image',
    media: media({
      url: IMG('edificio-1', 1024),
      mime: 'image/heic',
      previewUrl: IMG('edificio-1', 1024),
      thumbUrl: IMG('edificio-1', 480),
      width: 1024,
      height: 683,
      caption: 'La fachada (foto del iPhone)',
      // Lo que el Empleado IA entendió de la foto (solo equipo).
      aiSummary:
        'Fachada de una casa de dos pisos en ladrillo a la vista, con antejardín y garaje cubierto. Se ve en buen estado; no hay letrero ni dirección visibles.',
    }),
    reactions: [{ emoji: '❤️', by: 'team', userId: null, at: nowIso() }],
  })
  // Álbum: 6 fotos en ráfaga → cuadrícula 2×2 con «+3».
  const albumStart = k
  for (const name of ['casa-1', 'casa-2', 'casa-3', 'casa-4', 'casa-5', 'proyecto-1']) {
    const msg = push({
      role: 'user',
      content: '[Foto]',
      kind: 'image',
      media: media({
        url: IMG(name, 1024),
        mime: 'image/webp',
        thumbUrl: IMG(name, 480),
        width: 1024,
        height: 768,
        caption: k === albumStart ? 'Así quedó la remodelación' : null,
      }),
    })
    msg.createdAt = new Date(t0 + albumStart * 90_000 + (k - albumStart) * 4000).toISOString()
  }
  k = albumStart + 1
  push({
    role: 'user',
    content: '[Sticker]',
    kind: 'sticker',
    media: media({ url: IMG('proyecto-2', 480), mime: 'image/webp' }),
  })
  push({
    role: 'user',
    content: 'quiero saber cuánto cobran de comisión',
    kind: 'voice',
    media: media({
      url: '/mock-media/nota.wav',
      mime: 'audio/wav',
      durationMs: 6000,
      waveform: WAVE,
      voice: true,
      transcript:
        'Hola, quiero saber cuánto cobran de comisión por vender el apartamento en [¿Laureles?] y si ustedes toman las fotos.',
    }),
  })
  push({
    role: 'assistant',
    content:
      'Con gusto. Nuestra comisión es del 3 % y sí, hacemos fotos y video profesionales. Mira un ejemplo: https://arm.example.com/p/horizonte',
    kind: 'text',
    senderUserId: mockSessionUser()?.id ?? null,
    deliveryStatus: 'read',
    linkPreview: {
      url: 'https://arm.example.com/p/horizonte',
      title: 'Inmobiliaria Horizonte · Bizzgrowth ARM',
      description: 'Apartamentos y casas en venta y arriendo en Chía.',
      siteName: 'arm.example.com',
      imageUrl: IMG('obra-1', 480),
    },
    quoted: { id: first.id, preview: first.content, kind: 'text', fromCustomer: true },
  })
  push({
    role: 'user',
    content: '[Video]',
    kind: 'video',
    media: media({
      url: '/mock-media/recorrido.mov',
      mime: 'video/quicktime',
      posterUrl: IMG('proyecto-3', 480),
      durationMs: 47_000,
      size: 18_400_000,
      width: 1920,
      height: 1080,
      caption: 'Recorrido rápido',
    }),
  })
  push({
    role: 'user',
    content: '[Documento]',
    kind: 'document',
    media: media({
      url: '/mock-media/certificado.pdf',
      mime: 'application/pdf',
      name: 'Certificado de tradición y libertad.pdf',
      size: 248_000,
      aiSummary:
        'Certificado de tradición y libertad de un apartamento en Laureles, expedido el 20/11/2026. Sin anotaciones de embargo ni hipoteca vigente. El cliente parece querer avanzar con el estudio de títulos antes de ofertar.',
    }),
  })
  push({
    role: 'user',
    content: '[Ubicación]',
    kind: 'location',
    location: {
      latitude: 4.9183,
      longitude: -74.0275,
      name: 'Edificio Mirador del Parque',
      address: 'Cra. 6 #3-40, Chía, Cundinamarca',
    },
  })
  push({
    role: 'user',
    content: '[Contacto]',
    kind: 'contact',
    contacts: [
      { name: 'Carlos Pérez (copropietario)', phones: ['+573001234567'], organization: null },
    ],
  })
  // Trazabilidad (editado con historial, eliminado por el cliente, desde el celular y
  // desde el CRM, oculto «para mí», no entregado).
  const at = (min: number) => new Date(t0 + min * 60_000).toISOString()
  const me = mockSessionUser()
  push({
    role: 'user',
    content: 'Mi presupuesto para arreglos es 30 millones',
    kind: 'text',
    editedAt: at(40),
    starred: true,
    revisions: [
      rev('edit', 'customer', 'Mi presupuesto para arreglos es 20 millones', at(38)),
      rev('edit', 'customer', 'Mi presupuesto para arreglos es 25 millones', at(40)),
    ],
  })
  push({
    role: 'user',
    content: 'Mi cédula es 1.020.304.050, por si la necesitan',
    kind: 'text',
    deletedAt: at(42),
    deletedBy: 'customer',
    deletedVia: 'customer',
    revisions: [
      rev('delete', 'customer', 'Mi cédula es 1.020.304.050, por si la necesitan', at(42)),
    ],
  })
  push({
    role: 'assistant',
    content: 'Te puedo dejar el precio en 280 millones si cierras esta semana',
    kind: 'text',
    deliveryStatus: 'read',
    sentAt: at(43),
    deliveredAt: at(43),
    readAt: at(44),
    deletedAt: at(45),
    deletedBy: 'team',
    deletedVia: 'phone',
    revisions: [rev('delete', 'team', 'Te puedo dejar el precio…', at(45), 'phone')],
  })
  push({
    role: 'assistant',
    content: 'La dirección exacta es Cra. 6 #3-40, apto 502',
    kind: 'text',
    senderUserId: me?.id ?? null,
    deliveryStatus: 'delivered',
    deletedAt: at(46),
    deletedBy: 'team',
    deletedVia: 'crm',
    deletedByUserId: me?.id ?? null,
    deletedByName: me?.name ?? 'Asesor',
  })
  push({
    role: 'user',
    content: 'jajaja perdón, era para otro chat',
    kind: 'text',
    hiddenAt: at(47),
    hiddenBy: me?.id ?? null,
    hiddenByName: me?.name ?? 'Asesor',
  })
  push({
    role: 'assistant',
    content: 'Te confirmo la visita del sábado a las 10',
    kind: 'text',
    senderUserId: me?.id ?? null,
    deliveryStatus: 'failed',
  })
  push({
    role: 'assistant',
    content: '',
    kind: 'audio',
    senderUserId: mockSessionUser()?.id ?? null,
    deliveryStatus: 'delivered',
    media: media({
      url: '/mock-media/nota.wav',
      mime: 'audio/wav',
      durationMs: 6000,
      waveform: WAVE.slice().reverse(),
      voice: true,
    }),
  })
  conv.lastMessageAt = nowIso()
  conv.messageCount += k
  if (lead) lead.lastContactAt = conv.lastMessageAt
}
seed()

const find = (id: unknown) => messages.find((m) => m.id === id)

export const inboxRichHandlers: HttpHandler[] = [
  http.get(
    '/mock-media/nota.wav',
    () => new Response(tone(), { headers: { 'Content-Type': 'audio/wav' } }),
  ),
  http.get(
    '/mock-media/certificado.pdf',
    () => new Response(PDF, { headers: { 'Content-Type': 'application/pdf' } }),
  ),
  http.get(v1('/inbox/media-settings'), async () =>
    okJson({ settings: { ...INBOX_MEDIA_SETTINGS_DEFAULTS } }),
  ),
  http.get(v1('/inbox/starred'), async ({ request }) => {
    const c = new URL(request.url).searchParams.get('conversationId')
    const items = messages
      .filter((m) => m.starred && (!c || m.conversationId === c))
      .map((m) => {
        const conv = conversations.find((x) => x.id === m.conversationId)
        const lead = leads.find((l) => l.id === conv?.leadId)
        return {
          message: m,
          conversationId: m.conversationId,
          leadId: lead?.id ?? '',
          leadName: lead?.name ?? null,
          starredAt: m.createdAt,
        }
      })
    return okJson({ items })
  }),
  http.get(v1('/conversations/:id/messages/:messageId/link-preview'), async ({ params }) => {
    const m = find(params.messageId)
    return m ? okJson(m) : notFound('Mensaje')
  }),
  http.put(v1('/conversations/:id/messages/:messageId/reaction'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const m = find(params.messageId)
    const body = reactionInputSchema.safeParse(await request.json())
    if (!m || !body.success) return notFound('Mensaje')
    const me = mockSessionUser()?.id ?? null
    m.reactions = [
      ...(m.reactions ?? []).filter((r) => r.userId !== me),
      ...(body.data.emoji
        ? [{ emoji: body.data.emoji, by: 'team' as const, userId: me, at: nowIso() }]
        : []),
    ]
    return okJson(m)
  }),
  http.put(v1('/conversations/:id/messages/:messageId/star'), async ({ params, request }) => {
    const m = find(params.messageId)
    const { starred } = (await request.json()) as { starred: boolean }
    if (!m) return notFound('Mensaje')
    m.starred = starred
    return okJson({ messageId: m.id, starred })
  }),
  http.patch(v1('/conversations/:id/messages/:messageId'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const m = find(params.messageId)
    const body = editMessageSchema.safeParse(await request.json())
    if (!m || !body.success) return notFound('Mensaje')
    m.revisions = [...(m.revisions ?? []), rev('edit', 'team', m.content, nowIso())]
    m.content = body.data.content
    m.editedAt = nowIso()
    return okJson(m)
  }),
  http.delete(v1('/conversations/:id/messages/:messageId'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const m = find(params.messageId)
    if (!m) return notFound('Mensaje')
    const me = mockSessionUser()
    // El contenido se conserva (etiqueta «para todos por …» o marca de oculto).
    if (new URL(request.url).searchParams.get('for') === 'everyone') {
      m.deletedAt = nowIso()
      m.deletedBy = 'team'
      m.deletedVia = 'crm'
      m.deletedByUserId = me?.id ?? null
      m.deletedByName = me?.name ?? null
      m.revisions = [...(m.revisions ?? []), rev('delete', 'team', m.content, nowIso())]
    } else {
      m.hiddenAt = nowIso()
      m.hiddenBy = me?.id ?? null
      m.hiddenByName = me?.name ?? null
      m.revisions = [...(m.revisions ?? []), rev('hide', 'team', m.content, nowIso())]
    }
    return okJson(m)
  }),
  http.post(v1('/conversations/:id/messages/:messageId/restore'), async ({ params }) => {
    const m = find(params.messageId)
    if (!m) return notFound('Mensaje')
    m.hiddenAt = null
    m.revisions = [...(m.revisions ?? []), rev('restore', 'team', m.content, nowIso())]
    return okJson(m)
  }),
  http.post(v1('/conversations/:id/messages/:messageId/retry'), async ({ params }) => {
    const denied = requireWriter()
    if (denied) return denied
    const m = find(params.messageId)
    if (!m) return notFound('Mensaje')
    m.deliveryStatus = 'sent'
    m.sentAt = nowIso()
    return okJson(m)
  }),
  http.post(v1('/conversations/:id/typing'), async () => okJson({ sent: true })),
  http.get(v1('/conversations/:id/messages/:messageId/revisions'), async ({ params }) => {
    const m = find(params.messageId)
    return m ? okJson({ items: m.revisions ?? [] }) : notFound('Mensaje')
  }),
  http.post(v1('/conversations/:id/messages/:messageId/forward'), async ({ params, request }) => {
    const m = find(params.messageId)
    const body = forwardInputSchema.safeParse(await request.json())
    if (!m || !body.success) return notFound('Mensaje')
    const items = body.data.conversationIds.map((c) => {
      const copy: Message = {
        ...m,
        id: mockId(),
        conversationId: c,
        role: 'assistant',
        forwarded: true,
        createdAt: nowIso(),
        reactions: [],
      }
      messages.push(copy)
      return copy
    })
    return okJson({ items }, 201)
  }),
  http.post(v1('/conversations/:id/attachments'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    await delay(600)
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return notFound('Archivo')
    const voice = form.get('voice') === 'true'
    const kind = voice
      ? 'voice'
      : file.type.startsWith('image/')
        ? 'image'
        : file.type.startsWith('video/')
          ? 'video'
          : file.type.startsWith('audio/')
            ? 'audio'
            : 'document'
    const url = URL.createObjectURL(file)
    const msg: Message = {
      id: mockId(),
      conversationId: String(params.id),
      role: 'assistant',
      content: String(form.get('caption') ?? ''),
      whatsappMessageId: `wamid.${mockId().slice(-6)}`,
      tokensUsed: 0,
      createdAt: nowIso(),
      senderUserId: mockSessionUser()?.id ?? null,
      deliveryStatus: 'sent',
      kind,
      reactions: [],
      media: media({
        url,
        mime: file.type || 'application/octet-stream',
        name: file.name,
        size: file.size,
        thumbUrl: kind === 'image' ? url : null,
        voice,
        durationMs: Number(form.get('durationMs')) || null,
        caption: (form.get('caption') as string) || null,
      }),
    }
    messages.push(msg)
    return okJson(msg, 201)
  }),
]
