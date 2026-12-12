import {
  ASSISTANT_DRAFT_CONFLICT,
  ASSISTANT_NODE_IDS,
  ASSISTANT_NODE_SCHEMAS,
  type AssistantConfig,
  type AssistantNodeId,
  type AssistantState,
  type AssistantTestChatResult,
  type AssistantUsageMonth,
  type AssistantVersionSummary,
  assistantChangedNodes,
  assistantConfigSchema,
  assistantDiff,
  defaultAssistantConfig,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { mockTurnTrace, playTestActivity } from './assistant-test-activity'
import {
  apiError,
  daysAgo,
  hoursAgo,
  json,
  MOCK_USER_IDS,
  mockSessionUser,
  paginate,
  v1,
} from './shared-b'
import { mockTestVoice } from './voice'

/*
 * Módulo Asistente de demostración: borrador con control de revisión (409), versiones,
 * diferencias, restaurar, chat de prueba con traza simulada, búsqueda en documentos y consumo.
 * Solo admin: el resto recibe el mismo 404 que una ruta inexistente (como la API).
 */

interface StoredVersion {
  summary: AssistantVersionSummary
  config: AssistantConfig
}

const LAURA = { id: MOCK_USER_IDS.admin, fullName: 'Laura Restrepo' }
const clone = <T>(v: T): T => structuredClone(v)
const id = () => crypto.randomUUID()

const v1Config = defaultAssistantConfig()
v1Config.nodes.rules.extra_instructions =
  'Somos una inmobiliaria de Medellín especializada en arriendos en Laureles, Envigado y El Poblado.'
const v2Config = clone(v1Config)
v2Config.nodes.scheduling.duration_minutes = 45
const v3Config = clone(v2Config)
v3Config.nodes.welcome.assistant_name = 'Sofi'
v3Config.nodes.welcome.mention_catalog = true

const summary = (
  number: number,
  note: string,
  source: AssistantVersionSummary['source'],
  createdAt: string,
  by: typeof LAURA | null,
): AssistantVersionSummary => ({
  id: id(),
  number,
  note,
  source,
  restoredFromId: null,
  restoredFromNumber: null,
  createdBy: by,
  createdAt,
  isPublished: false,
})

let versions: StoredVersion[] = [
  { summary: summary(1, 'Configuración inicial', 'seed', daysAgo(20), null), config: v1Config },
  { summary: summary(2, 'Visitas de 45 minutos', 'publish', daysAgo(9), LAURA), config: v2Config },
  {
    summary: summary(3, 'Se presenta como Sofi y ofrece el catálogo', 'publish', daysAgo(2), LAURA),
    config: v3Config,
  },
]
let publishedId = versions[2]?.summary.id ?? ''
let draft: AssistantConfig = (() => {
  const d = clone(v3Config)
  d.nodes.search.max_properties = 2
  d.nodes.rules.never_say = [{ text: 'descuento especial', block_in_output: true }]
  return d
})()
let revision = 7
let draftUpdatedAt: string | null = hoursAgo(3)

const published = () => versions.find((v) => v.summary.id === publishedId)

function state(): AssistantState {
  const pub = published()
  return {
    draft,
    draftRevision: revision,
    draftBaseVersionId: publishedId,
    draftUpdatedAt,
    draftUpdatedBy: draftUpdatedAt ? LAURA : null,
    published: pub ? { ...pub.summary, isPublished: true } : null,
    changedNodes: pub ? assistantChangedNodes(pub.config, draft) : [],
    notices: [],
  }
}

const notFound = () => apiError(404, 'NOT_FOUND', 'No encontrado')
const onlyAdmin = () => (mockSessionUser()?.role === 'admin' ? null : notFound())
const conflict = () =>
  apiError(409, 'CONFLICT', 'Otra persona guardó cambios en el Empleado IA; recarga para verlos', {
    reason: ASSISTANT_DRAFT_CONFLICT,
  })

async function body(request: Request): Promise<Record<string, unknown>> {
  return ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>
}

function saveDraft(next: unknown, prefix: string[]) {
  const parsed = assistantConfigSchema.safeParse(next)
  if (!parsed.success) {
    return apiError(
      400,
      'VALIDATION_ERROR',
      'La configuración del Empleado IA no es válida',
      parsed.error.issues.map((i) => ({
        path: [...prefix, ...i.path],
        message: i.message,
        code: i.code,
      })),
    )
  }
  draft = parsed.data
  revision += 1
  draftUpdatedAt = new Date().toISOString()
  return null
}

function publishVersion(
  config: AssistantConfig,
  note: string,
  source: 'publish' | 'restore',
  from?: StoredVersion,
) {
  const s = summary(versions.length + 1, note, source, new Date().toISOString(), LAURA)
  if (from) {
    s.restoredFromId = from.summary.id
    s.restoredFromNumber = from.summary.number
  }
  versions = [...versions, { summary: s, config: clone(config) }]
  publishedId = s.id
  draft = clone(config)
  revision += 1
  draftUpdatedAt = null
}

const listed = () =>
  [...versions].reverse().map((v) => ({ ...v.summary, isPublished: v.summary.id === publishedId }))

function testReply(
  message: string,
  config: AssistantConfig,
): Pick<AssistantTestChatResult, 'response' | 'trace' | 'fallback'> {
  const text = message.toLowerCase()
  const name = config.nodes.welcome.assistant_name ?? 'el asistente virtual de Inmobiliaria Demo'
  const base = {
    simulated: true as const,
    rag: { chunks: 0, bestScore: null, documents: [] as string[] },
    filter: { masked: 0, kinds: [] as string[], blockedSentences: 0 },
    usage: {
      model: 'gemini-mock',
      tokensIn: 2140,
      tokensOut: 86,
      tokensThought: 0,
      tokensCached: 1200,
      rounds: 1,
      toolCalls: 0,
      deadlineHit: false,
    },
    wouldEscalate: false,
    warnings: [] as string[],
    durationMs: 1830,
    version: { id: null, number: null, mode: 'draft' as const },
  }
  if (/descuento|rebaja|negociar/.test(text)) {
    return {
      response:
        'Entiendo 🙌 Los precios los maneja directamente un asesor. Ya le paso tu solicitud para que te escriba.',
      fallback: false,
      trace: {
        ...base,
        tools: [
          {
            name: 'crear_escalacion',
            success: true,
            durationMs: 210,
            summary: 'motivo: negociación de precio',
          },
        ],
        filter: { masked: 0, kinds: ['never_say'], blockedSentences: 1 },
        wouldEscalate: true,
      },
    }
  }
  if (/sábado|visita|agendar|cita/.test(text)) {
    return {
      response: `¡Claro! Tengo estos horarios el sábado: 10:00, 11:15 y 15:30 (visitas de ${config.nodes.scheduling.duration_minutes} min). ¿Cuál te sirve? Para agendar necesito tu nombre completo y tu cédula ☑️`,
      fallback: false,
      trace: {
        ...base,
        tools: [
          {
            name: 'consultar_disponibilidad',
            success: true,
            durationMs: 340,
            summary: '3 horarios libres el sábado',
          },
        ],
      },
    }
  }
  return {
    response: `¡Hola! Soy ${name} 👋 Tengo ${config.nodes.search.max_properties} opciones en arriendo en Laureles que te pueden gustar. ¿Qué presupuesto manejas?`,
    fallback: false,
    trace: {
      ...base,
      tools: [
        {
          name: 'buscar_propiedades',
          success: true,
          durationMs: 420,
          summary: `${config.nodes.search.max_properties} propiedades en Laureles`,
        },
      ],
      rag: { chunks: 2, bestScore: 0.71, documents: ['Requisitos de arriendo.pdf'] },
      usage: { ...base.usage, toolCalls: 1, rounds: 2 },
    },
  }
}

let greeted = false

function usageMonths(): AssistantUsageMonth[] {
  const now = new Date()
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const turns = [412, 958, 1204, 1130, 870, 640][i] ?? 0
    const t = {
      turns,
      tokensIn: turns * 2300,
      tokensOut: turns * 95,
      tokensThought: 0,
      tokensCached: turns * 1100,
      toolCalls: Math.round(turns * 1.4),
      fallbacks: Math.round(turns * 0.01),
      timeouts: i === 0 ? 2 : 0,
      deadlineHits: 0,
      avgDurationMs: 2100,
    }
    return {
      ...t,
      period: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      bySource: [
        { ...t, source: 'whatsapp' as const, turns: Math.round(turns * 0.8) },
        { ...t, source: 'instagram' as const, turns: Math.round(turns * 0.15) },
        { ...t, source: 'test' as const, turns: Math.round(turns * 0.05) },
      ],
      byModel: [{ ...t, model: 'gemini-mock' }],
    }
  })
}

const target = (raw: unknown): AssistantConfig =>
  raw === 'published'
    ? (published()?.config ?? draft)
    : typeof raw === 'string' && raw !== 'draft'
      ? (versions.find((v) => v.summary.id === raw)?.config ?? draft)
      : draft

export const assistantConfigHandlers: HttpHandler[] = [
  http.get(v1('/assistant'), async () => {
    await delay(250)
    return onlyAdmin() ?? json(state())
  }),

  http.patch(v1('/assistant/draft/nodes/:node'), async ({ request, params }) => {
    await delay(400)
    const denied = onlyAdmin()
    if (denied) return denied
    const node = String(params.node) as AssistantNodeId
    if (!ASSISTANT_NODE_IDS.includes(node)) return notFound()
    const b = await body(request)
    if (b.expectedRevision !== revision) return conflict()
    const own = ASSISTANT_NODE_SCHEMAS[node].safeParse({
      ...draft.nodes[node],
      ...(b.values as object),
    })
    if (!own.success) {
      return apiError(
        400,
        'VALIDATION_ERROR',
        'Datos del nodo inválidos',
        own.error.issues.map((i) => ({ path: ['values', ...i.path], message: i.message })),
      )
    }
    return saveDraft({ ...draft, nodes: { ...draft.nodes, [node]: own.data } }, []) ?? json(state())
  }),

  http.post(v1('/assistant/draft/discard'), async ({ request }) => {
    await delay(300)
    const denied = onlyAdmin()
    if (denied) return denied
    if ((await body(request)).expectedRevision !== revision) return conflict()
    draft = clone(published()?.config ?? defaultAssistantConfig())
    revision += 1
    draftUpdatedAt = null
    return json(state())
  }),

  http.post(v1('/assistant/publish'), async ({ request }) => {
    await delay(500)
    const denied = onlyAdmin()
    if (denied) return denied
    const b = await body(request)
    if (b.expectedRevision !== revision) return conflict()
    const note = String(b.note ?? '').trim()
    if (note.length < 3) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', [
        { path: ['note'], message: 'La nota debe tener al menos 3 caracteres' },
      ])
    }
    publishVersion(draft, note, 'publish')
    return json(state())
  }),

  http.get(v1('/assistant/versions'), async ({ request }) => {
    await delay(250)
    return onlyAdmin() ?? json(paginate(listed(), new URL(request.url), 10))
  }),

  http.get(v1('/assistant/versions/:id'), async ({ request, params }) => {
    await delay(250)
    const denied = onlyAdmin()
    if (denied) return denied
    const i = versions.findIndex((v) => v.summary.id === params.id)
    const v = versions[i]
    if (!v) return notFound()
    const againstId = new URL(request.url).searchParams.get('against')
    const against = againstId ? versions.find((x) => x.summary.id === againstId) : versions[i - 1]
    return json({
      ...v.summary,
      isPublished: v.summary.id === publishedId,
      config: v.config,
      against: against ? { id: against.summary.id, number: against.summary.number } : null,
      diff: against ? assistantDiff(against.config, v.config) : [],
    })
  }),

  http.post(v1('/assistant/versions/:id/restore'), async ({ request, params }) => {
    await delay(450)
    const denied = onlyAdmin()
    if (denied) return denied
    const v = versions.find((x) => x.summary.id === params.id)
    if (!v) return notFound()
    const b = await body(request)
    if (b.expectedRevision !== revision) return conflict()
    if (b.mode === 'draft') {
      draft = clone(v.config)
      revision += 1
      draftUpdatedAt = new Date().toISOString()
    } else {
      publishVersion(
        v.config,
        String(b.note ?? `Volver a la versión ${v.summary.number}`),
        'restore',
        v,
      )
    }
    return json(state())
  }),

  http.post(v1('/assistant/test-chat'), async ({ request }) => {
    const denied = onlyAdmin()
    if (denied) return denied
    const b = await body(request)
    const cfg = target(b.config)
    const reply = testReply(String(b.message ?? ''), cfg)
    // «pensando…» con el paso de cada herramienta mientras «responde» (lento en demos).
    await playTestActivity(reply.trace.tools.map((t) => t.name))
    const pub = published()
    const version =
      b.config === 'draft' || b.config === undefined
        ? { id: null, number: null, mode: 'draft' as const }
        : {
            id: pub?.summary.id ?? null,
            number: pub?.summary.number ?? null,
            mode: 'published' as const,
          }
    const result: AssistantTestChatResult = {
      ...reply,
      trace: { ...reply.trace, version },
      privacyNotice: greeted
        ? null
        : 'Al escribirnos aceptas el tratamiento de tus datos según nuestra política de privacidad (Ley 1581).',
      media: [],
      voice: mockTestVoice(reply.response),
      historyCount: 2,
      turnTrace: mockTurnTrace(reply),
    }
    greeted = true
    return json(result)
  }),

  http.post(v1('/assistant/test-chat/reset'), async () => {
    greeted = false
    return onlyAdmin() ?? json({ reset: true })
  }),

  http.post(v1('/assistant/knowledge/search-test'), async ({ request }) => {
    await delay(500)
    const denied = onlyAdmin()
    if (denied) return denied
    const cfg = target((await body(request)).config)
    const k = cfg.nodes.knowledge
    return json({
      enabled: k.enabled,
      threshold: { strict: 0.65, normal: 0.5, broad: 0.4 }[k.precision],
      topK: k.top_k,
      maxContextChars: k.max_context_chars,
      results: [
        {
          documentId: id(),
          documentName: 'Requisitos de arriendo.pdf',
          similarity: 0.74,
          content:
            'Para arrendar pedimos: fotocopia de la cédula, certificado laboral con antigüedad mínima de 6 meses y un codeudor con finca raíz…',
          used: true,
        },
        {
          documentId: id(),
          documentName: 'Preguntas frecuentes.pdf',
          similarity: 0.58,
          content:
            'El estudio de crédito tarda entre 24 y 48 horas hábiles. No cobramos por el estudio…',
          used: true,
        },
        {
          documentId: id(),
          documentName: 'Políticas internas.pdf',
          similarity: 0.44,
          content: 'Horario de atención de lunes a sábado…',
          used: false,
        },
      ].slice(0, k.top_k),
      usedChars: 410,
    })
  }),

  http.get(v1('/assistant/usage'), async () => {
    await delay(300)
    return onlyAdmin() ?? json({ timezone: 'America/Bogota', months: usageMonths() })
  }),
]
