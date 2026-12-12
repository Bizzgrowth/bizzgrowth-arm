import type {
  AssistantTrace,
  CopilotHistoryChat,
  CopilotHistoryEntry,
  CopilotPerson,
  CopilotProposalOp,
  MessageMedia,
} from '@inmobiliaria/contracts'
import { properties } from './crm-seed'
import { WAVE } from './inbox-rich-media'

/*
 * datos del simulacro del historial del copiloto (Bandeja › Copiloto): el chat directo
 * de Laura (nota de voz con transcripción, foto que quedó en un apartamento, propuesta con fotos y
 * antes → después, foto enviada por el copiloto, error de la IA con reintento) y el grupo de
 * asesores (pedido de Andrés, descarte del filtro de una persona sin permisos e intento ignorado).
 * Foto de ejemplo del portal (`/img/portal`) y el tono generado del simulacro de la Bandeja.
 */

const MIN = 60_000
export const at = (minAgo: number) => new Date(Date.now() - minAgo * MIN).toISOString()
export const GROUP = '120363000000000501@g.us'
export const DIRECT = 'directo:7d0f2c1a-0000-4000-8000-0000000000c1'
const DIRECT_ANDRES = 'directo:7d0f2c1a-0000-4000-8000-0000000000c2'
const id = (n: number) => `7d0f2c1a-0000-4000-8000-${String(n).padStart(12, '0')}`
/** Foto de ejemplo (la del portal, de licencia libre): `name` distingue una de otra (va como parámetro de la URL). */
const IMG = (name: string, size: 480 | 1024) =>
  `/img/portal/hero-bogota-${size === 480 ? 640 : 1280}.webp?foto=${name}`
const PROP = { id: properties[0]?.id ?? id(900), title: properties[0]?.title ?? 'Apto 406' }

const LAURA: CopilotPerson = {
  memberId: '7d0f2c1a-0000-4000-8000-0000000000c1',
  name: 'Laura Gómez',
  phone: '+57••••••01',
  level: 'edit',
  status: 'authorized',
  connected: true,
  user: { name: 'Laura Gómez', avatarUrl: null },
}
const ANDRES: CopilotPerson = {
  memberId: '7d0f2c1a-0000-4000-8000-0000000000c2',
  name: 'Andrés Pérez',
  phone: '+57••••••47',
  level: 'query',
  status: 'authorized',
  connected: true,
  user: null,
}
const ANA: CopilotPerson = {
  memberId: '7d0f2c1a-0000-4000-8000-0000000000c3',
  name: 'Ana Torres',
  phone: null,
  level: 'none',
  status: 'authorized',
  connected: false,
  user: null,
}

const photo = (name: string, caption: string | null = null): MessageMedia => ({
  url: IMG(name, 1024),
  mime: 'image/webp',
  size: null,
  name: null,
  width: 1024,
  height: 768,
  durationMs: null,
  previewUrl: IMG(name, 1024),
  thumbUrl: IMG(name, 480),
  posterUrl: null,
  playUrl: null,
  waveform: null,
  animated: false,
  voice: false,
  caption,
  transcript: null,
  aiSummary: null,
  status: 'ready',
})

const VOICE_TEXT = 'Súbele el precio al apartamento de El Poblado a 800 millones, por favor'
const voice: MessageMedia = {
  ...photo('casa-1'),
  url: '/mock-media/nota.wav',
  mime: 'audio/wav',
  previewUrl: null,
  thumbUrl: null,
  durationMs: 6000,
  waveform: WAVE,
  voice: true,
  transcript: VOICE_TEXT,
}

const step = (tool: string, summary: string, ms = 0, ok = true) => ({
  tool,
  step: null,
  ok,
  ms,
  summary,
})
const trace = (
  n: number,
  durationMs: number,
  steps: AssistantTrace['steps'],
  o: Partial<AssistantTrace> = {},
): AssistantTrace => ({
  id: id(500 + n),
  outcome: 'replied',
  reason: null,
  durationMs,
  steps,
  reasoning: null,
  createdAt: at(0),
  ...o,
})
const AI = (tokens: string, ms: number) =>
  step('Consultó la IA', `gemini-2.5-flash · ${tokens} tokens (entrada 2.874 · salida 118)`, ms)

type Msg = Extract<CopilotHistoryEntry, { type: 'message' }>
const msg = (
  n: number,
  minAgo: number,
  direction: 'in' | 'out',
  text: string | null,
  o: Partial<Msg> = {},
): CopilotHistoryEntry => ({
  type: 'message',
  id: id(n),
  at: at(minAgo),
  direction,
  who: direction === 'in' ? 'Laura Gómez' : null,
  text,
  ignored: false,
  hasMedia: false,
  kind: 'text',
  author: direction === 'in' ? LAURA : null,
  media: null,
  photo: null,
  property: null,
  trace: null,
  ...o,
})

const priceOp: CopilotProposalOp = {
  kind: 'edit_property',
  title: `✏️ ${PROP.title} (PROP-0012)`,
  changes: [{ label: 'Precio de venta', before: '$780.000.000', after: '$800.000.000' }],
  lines: [],
  property: PROP,
  photos: [],
}
const photosOp: CopilotProposalOp = {
  kind: 'add_photos',
  title: `📷 Fotos de ${PROP.title}: agregar 2 al final`,
  changes: [],
  lines: [],
  property: PROP,
  photos: [
    {
      n: 1,
      role: 'add',
      url: IMG('casa-2', 1024),
      thumbUrl: IMG('casa-2', 480),
      state: 'saved',
    },
    {
      n: 2,
      role: 'add',
      url: IMG('casa-3', 1024),
      thumbUrl: IMG('casa-3', 480),
      state: 'saved',
    },
  ],
}

const proposal = (
  n: number,
  minAgo: number,
  o: Partial<Extract<CopilotHistoryEntry, { type: 'proposal' }>>,
): CopilotHistoryEntry => ({
  type: 'proposal',
  id: id(n),
  at: at(minAgo),
  kind: 'edit_property',
  who: 'Laura Gómez',
  summary: null,
  state: 'applied',
  result: null,
  resolvedAt: null,
  expiresAt: at(minAgo - 10),
  author: LAURA,
  ops: [],
  confirmedBy: null,
  confirmedAt: null,
  ...o,
})

export const THREADS: Record<string, CopilotHistoryEntry[]> = {
  [DIRECT]: [
    msg(1, 26 * 60, 'in', '¿Qué citas tengo mañana?', {
      trace: trace(1, 2400, [
        AI('2.992', 1900),
        step('Entendió el pedido', 'Intención: consultar datos (query)'),
        step('Consultó datos', 'appointments · respondió 3 líneas', 120),
      ]),
    }),
    msg(
      2,
      26 * 60 - 1,
      'out',
      'Mañana tienes 2 citas:\n• 9:00 a. m. — Apto 406 Laureles con Camila Restrepo\n• 3:30 p. m. — Casa Envigado con Andrés Gómez',
    ),
    msg(3, 95, 'in', VOICE_TEXT, {
      kind: 'voice',
      hasMedia: true,
      media: voice,
      trace: trace(3, 5200, [
        step('Transcribió la nota de voz', 'own · 6 s de audio', 1800),
        AI('2.992', 2600),
        step('Entendió el pedido', 'Intención: proponer cambios (actions)'),
        step('Propuso cambios (esperan el SÍ)', 'Editar apartamento'),
      ]),
    }),
    proposal(4, 94, {
      ops: [priceOp],
      result: '✅ Guardado: Precio de venta',
      resolvedAt: at(92),
      confirmedBy: 'Laura Gómez',
      confirmedAt: at(92),
    }),
    msg(5, 92, 'out', 'Listo ✅ Quedó en $800.000.000.'),
    msg(6, 40, 'in', null, {
      kind: 'image',
      hasMedia: true,
      media: photo('casa-2'),
      photo: 'saved',
      property: PROP,
    }),
    msg(7, 39, 'in', 'Agrega estas fotos al de El Poblado', {
      kind: 'image',
      hasMedia: true,
      media: photo('casa-3'),
      photo: 'saved',
      property: PROP,
      trace: trace(7, 3100, [
        AI('3.410', 2700),
        step('Entendió el pedido', 'Intención: proponer cambios (actions)'),
        step('Propuso cambios (esperan el SÍ)', 'Agregar fotos'),
      ]),
    }),
    proposal(8, 38, {
      kind: 'add_photos',
      ops: [photosOp],
      result: '📷 Fotos agregadas: 2',
      resolvedAt: at(37),
      confirmedBy: 'Laura Gómez',
      confirmedAt: at(37),
    }),
    msg(9, 36, 'in', null, { kind: 'image', hasMedia: true, photo: 'discarded' }),
    msg(10, 20, 'in', 'Muéstrame la 1', {
      trace: trace(10, 2100, [
        AI('2.120', 1900),
        step('Entendió el pedido', 'Intención: mostrar fotos (show_photos)'),
      ]),
    }),
    msg(11, 20, 'out', null, {
      kind: 'image',
      hasMedia: true,
      media: photo('casa-1', `Foto 1 de 12 (portada) · ${PROP.title}`),
      photo: 'sent',
      property: PROP,
    }),
    // El video para estados que armó el copiloto.
    msg(45, 19, 'out', null, {
      kind: 'video',
      hasMedia: true,
      media: {
        ...photo(
          'casa-1',
          `🎬 Aquí está el video de ${PROP.title} (22 s): vertical, listo para tu estado o un reel.`,
        ),
        url: '/mock-media/video-estados.mp4',
        mime: 'video/mp4',
        width: 1080,
        height: 1920,
        durationMs: 22000,
        previewUrl: null,
        thumbUrl: null,
        playUrl: '/mock-media/video-estados.mp4',
      },
      photo: 'sent',
    }),
    msg(12, 8, 'in', 'cámbiale eso al otro', {
      trace: trace(
        12,
        6800,
        [
          step(
            'La IA no dio una respuesta válida',
            'gemini-2.5-flash · 5.102 tokens (entrada 4.880 · salida 222)',
            6400,
            false,
          ),
          step(
            'Reintentó: la primera respuesta no sirvió',
            'Motivo ai_invalid: unknown_ref',
            0,
            false,
          ),
          step(
            'Error',
            'código ai_invalid · etapa ai · motivo unknown_ref · con reintento',
            0,
            false,
          ),
        ],
        { reason: 'Terminó con el error ai_invalid' },
      ),
    }),
    msg(
      13,
      8,
      'out',
      'No identifiqué a cuál apartamento, cliente o cita te refieres. Dímelo con su número o nombre (p. ej. «el 101» o «Andrés»). No hice ningún cambio.',
    ),
  ],
  [DIRECT_ANDRES]: [
    msg(30, 3, 'in', '¿A qué hora es la visita del jueves en Envigado?', {
      kind: 'voice',
      hasMedia: true,
      who: 'Andrés Pérez',
      author: ANDRES,
      media: { ...voice, transcript: '¿A qué hora es la visita del jueves en Envigado?' },
    }),
    // Una llamada de WhatsApp al copiloto (tarjeta + sus pedidos «en llamada»).
    {
      type: 'call',
      id: id(31),
      at: at(2.4),
      author: ANDRES,
      call: {
        status: 'ended',
        reason: null,
        startedAt: at(2.4),
        endedAt: at(0.2),
        durationSecs: 134,
        pinVerified: true,
        requests: 1,
        transcript: [
          { role: 'copilot', text: 'Hola, Andrés. Soy el copiloto. Para empezar, dime tu PIN.' },
          { role: 'person', text: 'mi pin es ••••' },
          { role: 'copilot', text: 'Listo, Andrés. ¿Qué necesitas?' },
          { role: 'person', text: '¿Qué citas tengo mañana?' },
          {
            role: 'copilot',
            text: 'Mañana tienes 2 citas: 10:00 a. m. Apto 406 con Laura y 3:00 p. m. Casa Envigado con Andrés.',
          },
        ],
        summarySent: true,
      },
    },
    msg(32, 2, 'in', '¿Qué citas tengo mañana?', {
      who: 'Andrés Pérez',
      author: ANDRES,
      viaCall: true,
    }),
    msg(
      33,
      1.9,
      'out',
      'Mañana tienes 2 citas:\n• 10:00 a. m. — Apto 406 con Laura\n• 3:00 p. m. — Casa Envigado con Andrés',
      { viaCall: true },
    ),
  ],
  [GROUP]: [
    msg(20, 50, 'in', '@Copiloto ¿cuántos leads nuevos entraron hoy?', {
      who: 'Andrés Pérez',
      author: ANDRES,
      trace: trace(20, 2300, [
        AI('2.540', 2000),
        step('Entendió el pedido', 'Intención: consultar datos (query)'),
        step('Consultó datos', 'leads_summary · respondió 2 líneas', 90),
      ]),
    }),
    msg(21, 49, 'out', 'Hoy entraron 4 leads nuevos: 3 por WhatsApp y 1 por Instagram.'),
    proposal(22, 30, {
      kind: 'cancel_appointment',
      who: 'Andrés Pérez',
      author: ANDRES,
      state: 'cancelled',
      ops: [
        {
          kind: 'cancel_appointment',
          title: '❌ Cancelar la cita de Andrés Gómez del jueves 3:00 p. m. (Casa Envigado)',
          changes: [],
          lines: [],
          property: null,
          photos: [],
        },
      ],
      result: 'cancelada por la persona',
      resolvedAt: at(28),
    }),
    {
      type: 'trace',
      id: id(23),
      at: at(12),
      author: ANA,
      trace: trace(
        23,
        40,
        [
          step(
            'Descartado por el filtro',
            'la persona no tiene permisos en el copiloto (no_permission)',
            0,
            false,
          ),
        ],
        {
          outcome: 'no_reply',
          reason: 'Descartado: la persona no tiene permisos en el copiloto',
        },
      ),
    },
    msg(24, 6, 'in', null, { who: 'Cliente curioso', ignored: true, author: null }),
  ],
}

export const CHATS: CopilotHistoryChat[] = [
  {
    chat: DIRECT,
    kind: 'direct',
    title: 'Laura Gómez',
    people: ['Laura Gómez'],
    lastAt: at(8),
    lastText: 'No identifiqué a cuál apartamento…',
    lastFrom: 'copilot',
    requests: 6,
    pending: 0,
    person: LAURA,
    lastKind: 'text',
  },
  {
    chat: DIRECT_ANDRES,
    kind: 'direct',
    title: 'Andrés Pérez',
    people: ['Andrés Pérez'],
    lastAt: at(3),
    lastText: '¿A qué hora es la visita del jueves en Envigado?',
    lastFrom: 'team',
    requests: 1,
    pending: 0,
    person: ANDRES,
    lastKind: 'voice',
  },
  {
    chat: GROUP,
    kind: 'group',
    title: 'Asesores Horizonte',
    people: ['Andrés Pérez'],
    lastAt: at(6),
    lastText: null,
    lastFrom: 'ignored',
    requests: 1,
    pending: 0,
    person: null,
    lastKind: null,
  },
]
