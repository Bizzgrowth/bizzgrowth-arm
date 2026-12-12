import {
  type GroupAuthor,
  type InboxGroupItem,
  type Message,
  type MessageCopilot,
  type MessageMedia,
  maskPhone,
  messagePreviewOf,
  sendMessageSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { compare, errorJson, notFound, nowIso, okJson } from './crm-seed'
import { WAVE } from './inbox-rich-media'
import { mockSessionUser, requireWriter, v1 } from './shared-b'

/*
 * Simulacro de Bandeja › Grupos: el grupo de asesores (del copiloto: pedido con mención,
 * respuesta con propuesta, nota de voz transcrita, fotos) y el de propietarios de un edificio. La
 * marca del copiloto solo llega al administrador y los celulares se enmascaran para solo lectura,
 * como en la API. Nombres, números e ids ficticios; foto de `public/img/portal`.
 */

const MIN = 60_000
const at = (minAgo: number) => new Date(Date.now() - minAgo * MIN).toISOString()
const uid = (n: number) => `9a1b2c3d-0000-4000-8000-${String(n).padStart(12, '0')}`
/** Foto de ejemplo (la del portal, de licencia libre): `name` distingue una de otra (va como parámetro de la URL). */
const IMG = (name: string, size: 480 | 1024) =>
  `/img/portal/hero-bogota-${size === 480 ? 640 : 1280}.webp?foto=${name}`
const COPILOT_GROUP = '120363000000000501@g.us'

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

type Person = { key: string; name: string | null; phone: string | null; team: GroupAuthor['team'] }
const P = {
  laura: { key: 'p-laura', name: 'Laura Gómez', phone: '+573104440011', team: 'member' },
  carlos: { key: 'p-carlos', name: 'Carlos Gómez', phone: '+573157778899', team: 'user' },
  mateo: { key: 'p-mateo', name: 'Mateo Arango', phone: '+573006661122', team: null },
  luz: { key: 'p-luz', name: 'Luz Elena Vélez', phone: '+573012223344', team: null },
  jorge: { key: 'p-jorge', name: null, phone: '+573118889900', team: null },
  martha: { key: 'p-martha', name: 'Martha Ospina', phone: '+573205556677', team: null },
} satisfies Record<string, Person>

const GROUPS = [
  { conv: uid(1), id: uid(101), name: 'Asesores Horizonte · Medellín', copilot: true },
  { conv: uid(2), id: uid(102), name: 'Propietarios Edificio Mirador del Parque', copilot: false },
  { conv: uid(3), id: uid(103), name: 'Obra Torre Vikelia', copilot: false },
]

let seq = 0
const messages: Message[] = []
const unread = new Map<string, number>([
  [uid(1), 2],
  [uid(2), 5],
])

function push(
  conv: string,
  minAgo: number,
  who: Person | 'line',
  m: Partial<Message> & { content: string },
  copilot: MessageCopilot | null = null,
): Message {
  seq++
  const line = who === 'line'
  const msg: Message = {
    id: uid(1000 + seq),
    conversationId: conv,
    role: line ? 'assistant' : 'user',
    whatsappMessageId: `wamid.grupo.${seq}`,
    tokensUsed: 0,
    createdAt: at(minAgo),
    kind: 'text',
    reactions: [],
    deliveryStatus: line ? 'read' : null,
    groupAuthor: line
      ? { key: 'linea', name: null, phone: null, team: null, line: true }
      : { key: who.key, name: who.name, phone: who.phone, team: who.team, line: false },
    copilot,
    ...m,
  }
  messages.push(msg)
  return msg
}

const mark = (direction: 'in' | 'out', proposal: MessageCopilot['proposal'] = null) => ({
  direction,
  status: direction === 'out' ? ('sent' as const) : ('handled' as const),
  chat: COPILOT_GROUP,
  proposal,
})

function seed() {
  const [a, b, c] = GROUPS.map((g) => g.conv) as [string, string, string]
  push(a, 190, P.carlos, {
    content: 'Buenos días equipo 👋 hoy muestro el 302 de Laureles a las 10',
  })
  push(a, 186, P.mateo, { content: '¿Alguien tiene las llaves del parqueadero del 406?' })
  push(a, 184, P.laura, { content: 'Las tengo yo, te las dejo en recepción' })
  const photo = push(a, 140, P.carlos, {
    content: '',
    kind: 'image',
    media: media({
      url: IMG('casa-3', 1024),
      mime: 'image/webp',
      thumbUrl: IMG('casa-3', 480),
      width: 1024,
      height: 768,
      caption: 'Así quedó la cocina del 302 después de la pintura',
    }),
  })
  photo.reactions = [
    {
      emoji: '😍',
      by: 'customer',
      userId: null,
      at: at(139),
      participant: 'p-laura',
      name: 'Laura',
    },
    {
      emoji: '👏',
      by: 'customer',
      userId: null,
      at: at(138),
      participant: 'p-mateo',
      name: 'Mateo',
    },
  ]
  push(a, 120, P.mateo, {
    content: '',
    kind: 'voice',
    media: media({
      url: '/mock-media/nota.wav',
      mime: 'audio/wav',
      durationMs: 6000,
      waveform: WAVE,
      voice: true,
      transcript:
        'Les cuento que la señora del 406 quiere bajar el arriendo a dos millones cuatrocientos, que la llamen hoy.',
    }),
  })
  const ask = push(
    a,
    45,
    P.laura,
    { content: '@ARM sube el arriendo del 406 a 2.500.000' },
    mark('in'),
  )
  push(
    a,
    44,
    'line',
    {
      content:
        'Apto 406 Laureles\n• Precio de arriendo: $2.300.000 → $2.500.000\n\n¿Lo guardo? Responde SÍ o NO citando este mensaje.',
      quoted: {
        id: ask.id,
        preview: ask.content,
        kind: 'text',
        fromCustomer: true,
        authorName: 'Laura Gómez',
      },
    },
    mark('out', { kind: 'edit_property', status: 'applied' }),
  )
  push(a, 43, P.laura, { content: 'SÍ' }, mark('in'))
  push(a, 43, 'line', { content: '✅ Guardado: el 406 quedó en $2.500.000.' }, mark('out'))
  push(a, 12, P.carlos, {
    content: 'Mañana no llego antes de las 9, ¿alguien abre la sala de ventas?',
  })
  push(a, 6, P.mateo, { content: 'Yo abro 🙌' })

  push(b, 600, P.luz, { content: 'Vecinos, ¿saben si ya arreglaron el ascensor de la torre 2?' })
  push(b, 590, 'line', {
    content: 'Buenas tardes, Luz Elena. El técnico viene el jueves a las 8 a. m. Les confirmamos.',
    senderUserId: uid(9),
    groupAuthor: { key: 'linea', name: 'Laura Restrepo', phone: null, team: 'user', line: true },
  })
  push(b, 300, P.jorge, { content: 'Gracias. Les mando foto de la filtración del parqueadero' })
  push(b, 299, P.jorge, {
    content: '',
    kind: 'image',
    media: media({
      url: IMG('edificio-4', 1024),
      mime: 'image/webp',
      thumbUrl: IMG('edificio-4', 480),
      width: 1024,
      height: 683,
    }),
  })
  push(b, 30, P.martha, { content: 'El administrador pidió el acta de la última asamblea' })
  push(b, 28, P.martha, {
    content: '',
    kind: 'document',
    media: media({
      url: '/mock-media/certificado.pdf',
      mime: 'application/pdf',
      name: 'Acta asamblea marzo.pdf',
      size: 245_000,
    }),
  })
  push(c, 2 * 24 * 60, P.carlos, { content: 'Avance de la obra: ya fundieron la losa del piso 7' })
}
seed()

const readOnly = () => mockSessionUser()?.role === 'read_only'
const isAdmin = () => mockSessionUser()?.role === 'admin'

/** Lo que ve cada rol (la marca del copiloto, solo el admin; celulares enmascarados en lectura). */
function view(m: Message): Message {
  const a = m.groupAuthor
  return {
    ...m,
    copilot: isAdmin() ? (m.copilot ?? null) : null,
    groupAuthor: a && readOnly() && a.phone ? { ...a, phone: maskPhone(a.phone) } : a,
  }
}

function item(g: (typeof GROUPS)[number]): InboxGroupItem {
  const last = messages
    .filter((m) => m.conversationId === g.conv)
    .sort((x, y) => compare(x.createdAt, y.createdAt))
    .at(-1)
  return {
    conversationId: g.conv,
    group: { id: g.id, name: g.name },
    lastMessage: last
      ? {
          preview: messagePreviewOf({ kind: last.kind, content: last.content, media: last.media }),
          role: last.role,
          kind: last.kind ?? null,
          authorName: last.groupAuthor?.line ? null : (last.groupAuthor?.name ?? null),
          fromLine: last.groupAuthor?.line ?? false,
          at: last.createdAt,
        }
      : null,
    unreadCount: unread.get(g.conv) ?? 0,
    copilot: g.copilot && isAdmin(),
    numberId: null,
  }
}

const groupOf = (id: unknown) => GROUPS.find((g) => g.conv === id)

export const inboxGroupHandlers: HttpHandler[] = [
  http.get(v1('/inbox/groups'), async ({ request }) => {
    await delay(200)
    const q = new URL(request.url).searchParams.get('q')?.toLowerCase() ?? ''
    const items = GROUPS.filter((g) => !q || g.name.toLowerCase().includes(q))
      .map(item)
      .sort((x, y) => compare(y.lastMessage?.at ?? '', x.lastMessage?.at ?? ''))
    return okJson({ enabled: true, items })
  }),
  http.get(v1('/inbox/groups/:id'), async ({ params }) => {
    await delay(200)
    const g = groupOf(params.id)
    if (!g) return notFound('Conversación')
    const people = new Map<string, { m: Message; n: number }>()
    for (const m of messages.filter((x) => x.conversationId === g.conv && !x.groupAuthor?.line)) {
      const key = m.groupAuthor?.key ?? ''
      const prev = people.get(key)
      people.set(key, {
        m: !prev || m.createdAt > prev.m.createdAt ? m : prev.m,
        n: (prev?.n ?? 0) + 1,
      })
    }
    const participants = [...people.values()]
      .sort((x, y) => compare(y.m.createdAt, x.m.createdAt))
      .map(({ m, n }) => {
        const a = view(m).groupAuthor
        return {
          key: a?.key ?? '',
          name: a?.name ?? null,
          phone: a?.phone ?? null,
          team: a?.team ?? null,
          messages: n,
          lastAt: m.createdAt,
        }
      })
    return okJson({
      item: item(g),
      since: at(30 * 24 * 60),
      copilotChat: g.copilot && isAdmin() ? COPILOT_GROUP : null,
      participants,
    })
  }),
  http.post(v1('/inbox/groups/:id/read'), async ({ params }) => {
    const g = groupOf(params.id)
    if (!g) return notFound('Conversación')
    unread.set(g.conv, 0)
    return okJson({ conversationId: g.conv, lastReadAt: nowIso() })
  }),
  // El hilo y la respuesta de un grupo (lo demás sigue a los manejadores de los clientes).
  http.get(v1('/conversations/:id/messages'), async ({ params }) => {
    const g = groupOf(params.id)
    if (!g) return undefined
    await delay(250)
    const items = messages
      .filter((m) => m.conversationId === g.conv)
      .sort((x, y) => compare(x.createdAt, y.createdAt))
      .map(view)
    return okJson({ items, nextBefore: null, conversations: [] })
  }),
  http.post(v1('/conversations/:id/messages'), async ({ params, request }) => {
    const g = groupOf(params.id)
    if (!g) return undefined
    const denied = requireWriter()
    if (denied) return denied
    const parsed = sendMessageSchema.safeParse(await request.json())
    if (!parsed.success) return errorJson(400, 'VALIDATION_ERROR', 'Escribe un mensaje')
    await delay(350)
    const quoted = parsed.data.replyToId
      ? messages.find((m) => m.id === parsed.data.replyToId)
      : undefined
    const msg = push(g.conv, 0, 'line', {
      content: parsed.data.content,
      deliveryStatus: 'sent',
      senderUserId: mockSessionUser()?.id ?? null,
      groupAuthor: {
        key: 'linea',
        name: mockSessionUser()?.name ?? null,
        phone: null,
        team: 'user',
        line: true,
      },
      ...(quoted
        ? {
            quoted: {
              id: quoted.id,
              preview: messagePreviewOf({
                kind: quoted.kind,
                content: quoted.content,
                media: quoted.media,
              }),
              kind: quoted.kind ?? null,
              fromCustomer: quoted.role === 'user',
              authorName: quoted.groupAuthor?.name ?? null,
            },
          }
        : {}),
    })
    return okJson(view(msg), 201)
  }),
]
