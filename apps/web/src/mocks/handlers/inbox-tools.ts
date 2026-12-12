import type { Attachment, ContactProfile, NewChatCheck } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { conversations, errorJson, leads, messages, notFound, nowIso, okJson } from './crm-seed'
import { mockId } from './crm-seed/core'
import { allItems, itemOf, read } from './inbox'
import * as st from './inbox-state'
import { mockSessionUser, requireWriter, v1 } from './shared-b'

/*
 * Mock de las herramientas de la bandeja: chat nuevo (números que terminan en 0000 "no
 * tienen WhatsApp"; con 1111 la línea es de Meta), perfil, adjuntos, búsqueda, bloqueo,
 * fijar/archivar/no leído, etiquetas, respuestas rápidas, límites y chats eliminados.
 */

const LINE = {
  numberId: '00000000-0000-4000-8000-00000000a001',
  name: 'Línea principal',
  phoneE164: '+573005550101',
  provider: 'evolution' as const,
  isDefault: true,
}
const PHOTOS = [
  '/img/portal/hero-bogota-640.webp',
  '/img/portal/hero-bogota-640.webp',
  '/img/portal/hero-bogota-640.webp',
]
const digits = (s: string) => s.replace(/\D/g, '')
const e164 = (s: string) => {
  const d = digits(s)
  return d.length === 10 && d.startsWith('3') ? `+57${d}` : `+${d}`
}
const forbidden = () => errorJson(403, 'FORBIDDEN', 'No tienes permiso para esta acción')
const isAdmin = () => mockSessionUser()?.role === 'admin'

function check(phoneRaw: string): NewChatCheck {
  const phone = e164(phoneRaw)
  const meta = phone.endsWith('1111')
  const lead = leads.find((l) => l.phone && digits(l.phone) === digits(phone))
  const conv = lead
    ? conversations.find((c) => c.leadId === lead.id && !st.deleted.has(c.id))
    : undefined
  const line = meta ? { ...LINE, provider: 'meta' as const } : LINE
  const base: NewChatCheck = {
    phone,
    status: 'ready',
    verified: !meta,
    line,
    lines: [line],
    requiresTemplate: meta,
    templatePreview: meta
      ? `Hola de nuevo, te escribe ${mockSessionUser()?.name.split(' ')[0] ?? 'tu asesor'} de Inmobiliaria Demo sobre tu consulta. ¿Quieres que sigamos con la información que pediste?`
      : null,
    existing: lead ? { leadId: lead.id, conversationId: conv?.id ?? null } : null,
    profileName: meta ? null : 'María Fernanda',
  }
  if (conv && st.blocked.has(conv.id)) return { ...base, status: 'blocked' }
  if (conv) return { ...base, status: 'existing' }
  if (meta) return { ...base, status: 'unverifiable', profileName: null }
  if (phone.endsWith('0000'))
    return { ...base, status: 'no_whatsapp', verified: false, profileName: null }
  return base
}

function profileOf(id: string): ContactProfile | null {
  const item = itemOf(id)
  if (!item) return null
  const msgs = messages.filter((m) => m.conversationId === id)
  const evo = item.route?.provider === 'evolution'
  const b = st.blocked.get(id)
  return {
    conversationId: id,
    leadId: item.lead.id,
    channel: item.lead.channel,
    source: item.lead.channel !== 'whatsapp' ? item.lead.channel : evo ? 'evolution' : 'meta',
    name: item.lead.name,
    profileName: evo ? `${item.lead.name?.split(' ')[0] ?? 'Cliente'} ✨` : item.lead.name,
    phone: item.lead.phone,
    hiddenNumber: false,
    channelHandle: item.lead.channelHandle,
    about: evo ? 'Buscando apartamento en Medellín 🏡' : null,
    isBusiness: evo ? id.charCodeAt(1) % 2 === 0 : null,
    business: null,
    picture: item.lead.avatarUrl ? item.lead.avatarUrl.replace('?', '?size=full&') : null,
    avatarUrl: item.lead.avatarUrl,
    blocked: b ? { at: b.at, byName: 'Laura Asesora', providerSynced: evo } : null,
    blockScope: item.lead.channel === 'whatsapp' ? 'provider' : 'crm',
    counts: {
      media: Math.min(PHOTOS.length, msgs.length ? 3 : 0),
      documents: msgs.length ? 1 : 0,
      links: msgs.filter((m) => /https?:\/\//.test(m.content)).length + (msgs.length ? 1 : 0),
      appointments: msgs.length > 6 ? 1 : 0,
    },
  }
}

function attachments(id: string, kind: string): Attachment[] {
  const at = nowIso()
  if (!messages.some((m) => m.conversationId === id)) return []
  if (kind === 'media') {
    return PHOTOS.map((url, i) => ({
      messageId: `${id.slice(0, 30)}${String(i).padStart(6, '0')}`,
      role: i % 2 ? 'assistant' : 'user',
      at,
      mediaType: 'image',
      mediaUrl: url,
      text: 'Foto del inmueble',
      urls: [],
    }))
  }
  if (kind === 'documents') {
    return [
      {
        messageId: id,
        role: 'user',
        at,
        mediaType: 'document',
        mediaUrl: null,
        text: '[El usuario envió un documento: certificado-laboral.pdf]',
        urls: [],
      },
    ]
  }
  return [
    {
      messageId: id,
      role: 'assistant',
      at,
      mediaType: null,
      mediaUrl: null,
      text: 'Mira el inmueble',
      urls: ['https://arm.example.com/p/horizonte/propiedades/mirador-del-parque-406'],
    },
  ]
}

export const inboxToolHandlers: HttpHandler[] = [
  http.post(v1('/inbox/new-chat/check'), async ({ request }) => {
    await delay(700)
    if (requireWriter()) return forbidden()
    const body = (await request.json()) as { phone?: string }
    return okJson(check(body.phone ?? ''))
  }),

  http.post(v1('/inbox/new-chat'), async ({ request }) => {
    await delay(600)
    if (requireWriter()) return forbidden()
    const body = (await request.json()) as { phone: string; text?: string; name?: string }
    const c = check(body.phone)
    if (c.status === 'no_whatsapp')
      return errorJson(409, 'NO_WHATSAPP', 'Este número no tiene WhatsApp: no se creó nada.')
    if (c.status === 'existing')
      return errorJson(409, 'CONFLICT', 'Ya tienes un chat con este número', {
        conversationId: c.existing?.conversationId,
      })
    const me = mockSessionUser()
    const base = leads[0]
    if (!base || !me) return notFound('Lead')
    const leadId = mockId()
    leads.unshift({
      ...base,
      id: leadId,
      phone: c.phone,
      name: body.name ?? c.profileName,
      source: 'advisor',
      assignedTo: me.id,
      status: 'new',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    })
    const convId = mockId()
    const conv0 = conversations[0]
    if (!conv0) return notFound('Conversación')
    conversations.unshift({
      ...conv0,
      id: convId,
      leadId,
      status: 'active',
      botPaused: true,
      botPausedReason: 'human_started',
      botPausedAt: nowIso(),
    })
    messages.push({
      id: mockId(),
      conversationId: convId,
      role: 'assistant',
      content: c.requiresTemplate ? (c.templatePreview ?? '') : (body.text ?? ''),
      whatsappMessageId: null,
      tokensUsed: 0,
      createdAt: nowIso(),
    })
    st.startedByAdvisor.add(convId)
    // Nace CONTACTO (no lead) hasta que responda.
    st.contactLeads.add(leadId)
    read.add(convId)
    return okJson(
      { conversationId: convId, leadId, contactCreated: true, item: itemOf(convId) },
      201,
    )
  }),

  http.get(v1('/inbox/blocked'), async () => {
    await delay(200)
    const items = [...st.blocked.entries()].map(([convId, b]) => {
      const it = itemOf(convId)
      return {
        id: convId,
        leadId: it?.lead.id ?? null,
        conversationId: convId,
        name: it?.lead.name ?? null,
        channel: it?.lead.channel ?? 'whatsapp',
        phone: it?.lead.phone ?? null,
        channelHandle: it?.lead.channelHandle ?? null,
        numberId: LINE.numberId,
        providerSynced: true,
        reason: b.reason,
        blockedAt: b.at,
        blockedByName: 'Laura Asesora',
      }
    })
    return okJson({ items })
  }),
  http.delete(v1('/inbox/blocked/:id'), async ({ params }) => {
    if (requireWriter()) return forbidden()
    st.blocked.delete(String(params.id))
    return okJson({ blocked: false, providerSynced: true, note: null })
  }),

  http.get(v1('/inbox/deleted'), async () => {
    if (!isAdmin()) return forbidden()
    const items = [...st.deleted.entries()].map(([convId, d]) => {
      const conv = conversations.find((c) => c.id === convId)
      const lead = leads.find((l) => l.id === conv?.leadId)
      return {
        conversationId: convId,
        leadId: lead?.id ?? convId,
        name: lead?.name ?? null,
        phone: lead?.phone ?? null,
        deletedAt: d.at,
        deletedByName: d.by,
        lastMessageAt: d.at,
      }
    })
    return okJson({ items })
  }),

  http.get(v1('/inbox/labels'), async () => {
    const counts = new Map<string, number>()
    for (const ids of st.chatLabels.values())
      for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
    return okJson({ items: st.labels.map((l) => ({ ...l, count: counts.get(l.id) ?? 0 })) })
  }),
  http.post(v1('/inbox/labels'), async ({ request }) => {
    if (!isAdmin()) return forbidden()
    const body = (await request.json()) as { name: string; color?: string }
    if (st.labels.some((l) => l.name.toLowerCase() === body.name.trim().toLowerCase())) {
      return errorJson(409, 'CONFLICT', 'Ya existe una etiqueta con ese nombre')
    }
    const label = {
      id: mockId(),
      name: body.name.trim(),
      color: (body.color ?? 'blue') as 'blue',
      count: 0,
    }
    st.labels.push(label)
    return okJson(label, 201)
  }),
  http.patch(v1('/inbox/labels/:id'), async ({ params, request }) => {
    if (!isAdmin()) return forbidden()
    const l = st.labels.find((x) => x.id === params.id)
    if (!l) return notFound('Etiqueta')
    Object.assign(l, (await request.json()) as object)
    return okJson(l)
  }),
  http.delete(v1('/inbox/labels/:id'), async ({ params }) => {
    if (!isAdmin()) return forbidden()
    const i = st.labels.findIndex((x) => x.id === params.id)
    if (i < 0) return notFound('Etiqueta')
    st.labels.splice(i, 1)
    for (const [k, ids] of st.chatLabels)
      st.chatLabels.set(
        k,
        ids.filter((x) => x !== params.id),
      )
    return okJson({ id: String(params.id), deleted: true })
  }),

  http.get(v1('/inbox/quick-replies'), async () => {
    if (requireWriter()) return forbidden()
    return okJson({ items: st.quickReplies })
  }),
  http.post(v1('/inbox/quick-replies'), async ({ request }) => {
    if (!isAdmin()) return forbidden()
    const body = (await request.json()) as { shortcut: string; title: string; body: string }
    const q = {
      id: mockId(),
      shortcut: body.shortcut.toLowerCase(),
      title: body.title,
      body: body.body,
      updatedAt: nowIso(),
    }
    st.quickReplies.push(q)
    return okJson(q, 201)
  }),
  http.patch(v1('/inbox/quick-replies/:id'), async ({ params, request }) => {
    if (!isAdmin()) return forbidden()
    const q = st.quickReplies.find((x) => x.id === params.id)
    if (!q) return notFound('Respuesta rápida')
    Object.assign(q, (await request.json()) as object, { updatedAt: nowIso() })
    return okJson(q)
  }),
  http.delete(v1('/inbox/quick-replies/:id'), async ({ params }) => {
    if (!isAdmin()) return forbidden()
    const i = st.quickReplies.findIndex((x) => x.id === params.id)
    if (i < 0) return notFound('Respuesta rápida')
    st.quickReplies.splice(i, 1)
    return okJson({ id: String(params.id), deleted: true })
  }),

  http.get(v1('/inbox/settings'), async () => okJson(st.settings)),
  http.patch(v1('/inbox/settings'), async ({ request }) => {
    if (!isAdmin()) return forbidden()
    Object.assign(st.settings, (await request.json()) as object, { updatedAt: nowIso() })
    return okJson(st.settings)
  }),

  http.get(v1('/inbox/:id/profile'), async ({ params }) => {
    await delay(350)
    const p = profileOf(String(params.id))
    return p ? okJson(p) : notFound('Conversación')
  }),
  http.get(v1('/inbox/:id/attachments'), async ({ params, request }) => {
    await delay(250)
    const kind = new URL(request.url).searchParams.get('kind') ?? 'media'
    return okJson({ items: attachments(String(params.id), kind), nextCursor: null })
  }),
  http.get(v1('/inbox/:id/search'), async ({ params, request }) => {
    await delay(200)
    const q = (new URL(request.url).searchParams.get('q') ?? '').toLowerCase()
    const items = messages
      .filter(
        (m) =>
          m.conversationId === params.id &&
          m.role !== 'system' &&
          m.content.toLowerCase().includes(q),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 100)
      .map((m) => ({
        messageId: m.id,
        role: m.role,
        at: m.createdAt,
        snippet: m.content.slice(0, 160),
      }))
    return okJson({ items, truncated: false })
  }),

  http.post(v1('/conversations/:id/pin'), async ({ params, request }) => {
    const id = String(params.id)
    const { pinned } = (await request.json()) as { pinned: boolean }
    if (pinned && st.pinned.size >= 3 && !st.pinned.has(id))
      return errorJson(409, 'CONFLICT', 'Puedes fijar hasta 3 chats')
    if (pinned) {
      st.pinned.set(id, nowIso())
      st.archived.delete(id)
    } else st.pinned.delete(id)
    return okJson(itemOf(id))
  }),
  http.post(v1('/conversations/:id/archive'), async ({ params, request }) => {
    const id = String(params.id)
    const { archived } = (await request.json()) as { archived: boolean }
    if (archived) {
      st.archived.set(id, nowIso())
      st.pinned.delete(id)
    } else st.archived.delete(id)
    return okJson(itemOf(id))
  }),
  http.post(v1('/conversations/:id/unread'), async ({ params }) => {
    st.markedUnread.add(String(params.id))
    return okJson(itemOf(String(params.id)))
  }),
  http.put(v1('/conversations/:id/labels'), async ({ params, request }) => {
    if (requireWriter()) return forbidden()
    const { labelIds } = (await request.json()) as { labelIds: string[] }
    st.chatLabels.set(String(params.id), labelIds)
    return okJson(itemOf(String(params.id)))
  }),
  http.post(v1('/conversations/:id/block'), async ({ params, request }) => {
    await delay(400)
    if (requireWriter()) return forbidden()
    const id = String(params.id)
    const { reason } = (await request.json()) as { reason?: string }
    st.blocked.set(id, { at: nowIso(), reason: reason ?? null })
    const social = itemOf(id)?.lead.channel !== 'whatsapp'
    return okJson({
      blocked: true,
      providerSynced: !social,
      note: social
        ? 'Instagram y Messenger no permiten bloquear por su API: quedó bloqueado en el CRM.'
        : null,
    })
  }),
  http.delete(v1('/conversations/:id/block'), async ({ params }) => {
    if (requireWriter()) return forbidden()
    st.blocked.delete(String(params.id))
    return okJson({ blocked: false, providerSynced: true, note: null })
  }),
  http.delete(v1('/conversations/:id'), async ({ params }) => {
    if (requireWriter()) return forbidden()
    // Como la API: ya eliminado (por otra persona) o inexistente → 404 genérico.
    if (st.deleted.has(String(params.id)) || !itemOf(String(params.id)))
      return notFound('Conversación')
    st.deleted.set(String(params.id), { at: nowIso(), by: mockSessionUser()?.name ?? 'Equipo' })
    return okJson({ id: String(params.id), deleted: true })
  }),
  http.post(v1('/conversations/:id/restore'), async ({ params }) => {
    if (!isAdmin()) return forbidden()
    st.deleted.delete(String(params.id))
    return okJson(itemOf(String(params.id)))
  }),
]

/** Para las pruebas: lo que la lista ve ahora. */
export const inboxItemsNow = () => allItems()
