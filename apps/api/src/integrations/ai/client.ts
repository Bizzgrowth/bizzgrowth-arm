import type {
  AiLlmErrorKind,
  AiProvider,
  AiTranscriptionProvider,
  AssistantRuntime,
} from '@inmobiliaria/contracts'
import { type HttpFetch, readBody, request, UpstreamError } from '../http'
import { type AiAssistClient, createAssistClient } from './assist'
import { type AiAutomationsClient, createAutomationsClient } from './automations'
import type { CopilotRunRequest, CopilotRunResult } from './copilot'
import { type AiWebClient, createWebClient } from './copilot-web'
import { type AiImageClient, createImageClient } from './images'

/*
 * Cliente del servicio de IA interno (`apps/ai`, contrato docs/api/ai-service.md parte A).
 * Cabecera `X-Internal-Token`. Los fallos se lanzan como `UpstreamError` (status 503
 * AI_NOT_CONFIGURED / 502 / 0 red) para que el llamador degrade: mensaje de contingencia +
 * escalación en el pipeline, documento en `error` en RAG.
 */

/**
 * cadena de modelos del turno (1–4 eslabones en orden de prioridad; si uno falla,
 * responde el siguiente). Las claves van DESCIFRADAS: solo viajan por la red interna API → IA y
 * nunca se registran en logs. `null`/ausente = la IA usa su configuración por variables.
 */
export interface AiLlmLink {
  provider: AiProvider
  model: string
  api_key: string
  base_url: string | null
}
export interface AiLlmConfig {
  chain: AiLlmLink[]
}

/** listado numerado que vio el cliente (ids en el orden mostrado). */
export interface ShownList {
  ids: string[]
  /** ISO: cuándo se mostró (para no repetirlo en los turnos siguientes). */
  at: string
  /** Total de inmuebles que cumplían la búsqueda (el listado muestra hasta `list_max`). */
  total: number | null
  catalog_url: string | null
}

export interface AgentRunRequest {
  /** cadena de respaldo de la plataforma (ver `AiLlmConfig`). */
  llm?: AiLlmConfig | null
  tenant: {
    id: string
    name: string
    slug: string
    bot_prompt: string | null
    public_catalog_url: string | null
    currency: string
    timezone: string
  }
  lead: {
    id: string | null
    name: string | null
    /** Null en Instagram/Messenger sin teléfono. */
    phone: string | null
    status: string
    score: number
    preferences: Record<string, unknown>
    tags: string[]
  } | null
  conversation: {
    id: string | null
    bot_paused: boolean
    /** primer contacto (null/ausente = la IA lo deduce). */
    first_contact?: boolean | null
    /** la API acaba de enviar el aviso de privacidad (la IA no lo repite ni re-saluda). */
    privacy_notice_sent?: boolean
    messages: { role: 'user' | 'assistant' | 'system'; content: string; created_at: string }[]
  }
  context: {
    shown_property_ids: string[]
    shown_properties?: {
      id: string
      title: string
      price?: number | null
      address?: string | null
      zone?: string | null
      city?: string | null
      /** False si la propiedad ya no está `active` (no ofrecerla, no reenviar media). */
      available?: boolean
      /** `reserved` = reservada (la IA dice que está reservada, no que se vendió). */
      status?: 'reserved'
    }[]
    /** Ids ya mostrados que hoy NO están disponibles (inactiva, vendida, arrendada, borrada). */
    unavailable_property_ids?: string[]
    media_sent: string[]
    /** último LISTADO numerado mostrado (referencias "el primero", "el 3", "el de 73 m²"). */
    shown_list?: ShownList | null
    /** señales de posible spam en lo pendiente (dudoso); null = ninguna. */
    spam_check?: { category: string; signals: string[] } | null
  }
  appointments: {
    id: string
    scheduled_at: string
    status: string
    property_id: string | null
    property_title: string | null
    /** False si la propiedad de la cita dejó de estar `active`; null sin propiedad. */
    property_available?: boolean | null
    /**
     * respuesta SÍ/NO al recordatorio de 24 h. `pending` = la IA usa `confirmar_asistencia`
     * si el cliente responde; `declined` llega también con la cita ya cancelada (recién).
     */
    client_confirmation?: string
    client_confirmation_at?: string | null
    /** veces que se reprogramó (tope del nodo Agendamiento). */
    rescheduled_count?: number
  }[]
  /** Memoria del lead (perfil + resumen acumulado); solo datos de ESTE lead. */
  memory?: {
    summary: string | null
    profile: Record<string, unknown>
    summarized_through: string | null
    messages_total: number
    messages_not_in_window: number
  }
  /** Credencial firmada del turno: la IA la reenvía en `X-Bot-Turn` (nunca la ve el modelo). */
  turn_token?: string
  /**
   * Canal del turno (opcional; ausente = WhatsApp). Instagram/Messenger: texto sin formato de
   * WhatsApp y, si `has_phone=false`, el asistente pide el teléfono solo si el cliente quiere
   * que lo llamen (lo guarda con `actualizar_lead(telefono)` → update-lead `contact_phone`).
   */
  channel?: {
    type: 'whatsapp' | 'instagram' | 'messenger'
    has_phone: boolean
    handle: string | null
  }
  rag_context: string | null
  inbound: {
    text: string
    media_descriptions: string[]
    sender_name: string | null
    phone: string | null
  }
  now: string
  /** (§A.2b): datos de la inmobiliaria para presentarse (nombre, saludo, horario…). */
  tenant_profile?: {
    name: string
    greeting: string | null
    working_hours: { start: string; end: string; days: number[] }
    timezone: string
    catalog_url: string
    privacy_policy_url: string
  }
  /** (§A.2b): configuración del asistente compilada (`assistantRuntimeSchema`). */
  assistant_config?: AssistantRuntime
  /** menús de opciones que puede ofrecer (ausente/null = apagado: solo texto). */
  menus?: AgentMenusRuntime | null
}

/**
 * menús de la inmobiliaria para la IA (`modules/messaging/menus/from-ai.ts`). Los casos
 * fijos traen sus acciones y textos; los dinámicos, cuántas opciones como máximo.
 */
export interface AgentMenusRuntime {
  enabled: boolean
  cases: {
    after_property: { enabled: boolean; options: { action: string; title: string }[] }
    closing: { enabled: boolean; options: { action: string; title: string }[] }
    after_listing: { enabled: boolean; max_options: number }
    offer_slots: { enabled: boolean; max_options: number }
  }
}

/**
 * menú que pidió la IA en el turno (`ofrecer_opciones`). `menu` = caso; en los fijos,
 * `omit` = acciones que no aplican (sin video…); en los dinámicos, `options` = cupos
 * (`menu:slot:<ISO>`) o inmuebles listados (`menu:prop:<uuid>`) con su texto.
 */
export interface AgentQuickReplies {
  menu: string
  options?: { id: string; title: string; description?: string | null }[]
  omit?: string[]
}

/** Consumo del turno (los campos nuevos los envía la IA desde el paquete C). */
export interface AgentUsage {
  tokens_in: number
  tokens_out: number
  model: string
  tokens_thought?: number
  tokens_cached?: number
  rounds?: number
  tool_calls?: number
  duration_ms?: number
  deadline_hit?: boolean
  /** proveedor que terminó el turno. */
  provider?: string
  /** cada eslabón intentado, en orden (el último con `ok` respondió). */
  attempts?: AgentUsageAttempt[]
}

export interface AgentUsageAttempt {
  provider: string
  model: string
  ok: boolean
  error: AiLlmErrorKind | null
  rounds?: number
  tokens_in?: number
  tokens_out?: number
  tokens_thought?: number
  tokens_cached?: number
}

export interface AgentMedia {
  property_id: string
  urls: string[]
  type: 'image' | 'video'
}

export interface AgentRunResult {
  reply_text: string
  media: AgentMedia[]
  actions_performed: string[]
  escalated: boolean
  context_update: {
    shown_property_ids?: string[]
    shown_properties?: { id: string; title: string }[]
    media_sent?: string[]
    /** el listado numerado de ESTE turno (la API lo devuelve en el siguiente). */
    shown_list?: ShownList | null
  } | null
  usage: AgentUsage | null
  /** Perfil del lead ya fusionado (sin pérdida) con lo aprendido en el turno. */
  memory_update?: { profile: Record<string, unknown> } | null
  /** menú de opciones a enviar con la respuesta (null = solo texto). */
  quick_replies?: AgentQuickReplies | null
  tool_trace?: unknown[]
  /**
   * razonamiento que entregó el proveedor (DeepSeek `reasoning_content`, Anthropic
   * `thinking`), ya recortado por la IA. Solo para la traza interna de la Bandeja.
   */
  reasoning?: string | null
  /**
   * `bot_paused` (no se ejecutó o el asistente pausó la conversación), `no_reply` (decidió
   * que el turno no necesita respuesta, sin pausar ni escalar), `model_unavailable` o
   * `deadline_exceeded` (contingencia).
   */
  skipped_reason: string | null
  /** con `no_reply`, por qué (interno: traza y monitor; nunca al cliente). */
  no_reply_reason?: string | null
  fallback: boolean
  /** avisos de configuración (texto recortado, nodo ilegible…). */
  warnings?: string[]
  /** eco de `assistant_config.version`. */
  assistant_version?: { id: string | null; number: number | null; mode: string } | null
  /**
   * intento de manipulación detectado en el turno (tipos y origen; nunca el texto) y si el
   * filtro de salida de la IA reemplazó la respuesta. Ausente/null = nada que anotar.
   */
  security?: {
    injection_attempt: boolean
    kinds?: string[]
    sources?: string[]
    output_blocked?: string | null
  } | null
}

/** adjunto a entender. `text` = documento ya convertido a texto (recortado por la API). */
export type MediaInput = { llm?: AiLlmConfig | null; maxChars?: number } & (
  | {
      kind: 'audio'
      data: Uint8Array
      mimeType: string
      /** quién transcribe (Configuración › Bandeja); sin él, `own` (propio y respaldo). */
      transcriber?: AiTranscriptionProvider
      /** ciudades y barrios del inventario de la inmobiliaria (para escribirlos bien). */
      vocabulary?: string[]
    }
  | { kind: 'image'; data: Uint8Array; mimeType: string; caption?: string }
  | { kind: 'document'; filename: string; text: string }
  | { kind: 'document'; filename: string; pdf: Uint8Array }
)

/** Quién procesó el adjunto y cuánto consumió (tabla de uso de la IA; nunca el contenido). */
export interface MediaUsage {
  provider: string
  model: string
  tokens_in: number
  tokens_out: number
  attempts?: AgentUsageAttempt[]
}

export interface MediaUnderstanding {
  text: string
  /** Null en el modo simulado de la IA. */
  usage: MediaUsage | null
}

export interface SummarizeMemoryRequest {
  /** misma cadena de respaldo que el turno. */
  llm?: AiLlmConfig | null
  tenant: { id: string; name: string; timezone: string }
  previous_summary: string | null
  profile: Record<string, unknown>
  messages: { role: string; content: string; created_at: string }[]
}

export interface SummarizeMemoryResult {
  summary: string
  profile: Record<string, unknown>
  fallback: boolean
}

export interface AiHealth {
  status: string
  ai_configured: boolean
  fake_mode: boolean
  integrations: Record<string, unknown>
}

export interface AiClient {
  readonly configured: boolean
  health(): Promise<AiHealth>
  /** `timeoutMs`: plazo de ESTE turno (por defecto `agentTimeoutMs` del cliente). */
  runAgent(req: AgentRunRequest, opts?: { timeoutMs?: number }): Promise<AgentRunResult>
  /** Resumen acumulado + perfil de UN lead (`/memory/summarize`). */
  summarizeMemory(req: SummarizeMemoryRequest): Promise<SummarizeMemoryResult>
  /**
   * entender un adjunto del cliente (nota de voz → transcripción; imagen → descripción;
   * documento → resumen). Usa el primer proveedor de la cadena `llm` que sepa hacerlo y sigue
   * con el siguiente si falla. 503 `MEDIA_NOT_SUPPORTED` si ninguno puede; 502 si todos fallaron.
   */
  understand(input: MediaInput): Promise<MediaUnderstanding>
  /**
   * Foto → JPEG para Instagram (`/media/to-jpeg`; no usa el modelo). Opcional en los
   * dobles de prueba: sin él no hay conversión y el pipeline envía el enlace de la ficha.
   */
  toJpeg?(image: Uint8Array, opts?: { maxSide?: number }): Promise<Uint8Array>
  embeddings(texts: string[], task: 'document' | 'query'): Promise<number[][]>
  chunk(text: string, opts?: { maxChars?: number; overlap?: number }): Promise<string[]>
  /** Texto libre → campos de propiedad en snake_case (A.5; null si no se hallan). */
  extractProperty(text: string): Promise<Record<string, unknown>>
  /**
   * Revisión de moderación de un anuncio: obsceno, sexual o engañoso. Opcional: sin
   * servicio de IA solo aplican las reglas locales (`modules/moderation/text.ts`).
   */
  moderateListing?(req: ListingModerationRequest): Promise<ListingModerationResult>
  /** copiloto del equipo por WhatsApp (`/copilot/run`). Opcional en los dobles de prueba. */
  runCopilot?(req: CopilotRunRequest): Promise<CopilotRunResult>
  /** imágenes con IA del copiloto del equipo (`/images/*`). Opcional en los dobles. */
  images?: AiImageClient
  /** seguimiento y encuesta del Empleado IA (`/automations/*`). Opcional en los dobles. */
  automations?: AiAutomationsClient
  /** borrador para el asesor y resumen de notas de voz. Opcional en los dobles. */
  assist?: AiAssistClient
  /** búsqueda en internet del copiloto del equipo (`/copilot/web-answer`). Opcional. */
  web?: AiWebClient
}

import type { ListingModerationRequest, ListingModerationResult } from './moderation'

export type { ListingModerationRequest, ListingModerationResult } from './moderation'

export interface AiClientOptions {
  baseUrl: string
  token: string
  fetch: HttpFetch
  agentTimeoutMs?: number
}

/** Un audio largo o un PDF con respaldo de proveedor: más plazo que una llamada corta. */
const MEDIA_TIMEOUT_MS = 90_000
/**
 * una nota de voz puede pasar por la transcripción propia (hasta 160 s) y después por dos
 * proveedores (≈45 s cada uno). Queda por debajo de los 300 s que vive el trabajo `inbound`.
 */
const AUDIO_TIMEOUT_MS = 280_000

type Envelope<T> =
  | { success: true; data: T }
  | { success: false; error: { code?: string; message?: string } | string }

export function createAiClient(opts: AiClientOptions): AiClient {
  const base = opts.baseUrl.replace(/\/+$/, '')

  async function call<T>(path: string, json?: unknown, timeoutMs = 30_000): Promise<T> {
    const res = await request(opts.fetch, 'Servicio de IA', `${base}${path}`, {
      method: json === undefined ? 'GET' : 'POST',
      headers: { 'X-Internal-Token': opts.token },
      json,
      timeoutMs,
    })
    const body = (await readBody(res)) as Envelope<T> | null
    if (!res.ok || !body || body.success !== true) {
      const err = body && body.success === false ? body.error : null
      const message = typeof err === 'string' ? err : (err?.message ?? `respuesta ${res.status}`)
      const code = typeof err === 'object' && err ? err.code : undefined
      throw new UpstreamError(
        'Servicio de IA',
        res.ok ? 502 : res.status,
        `Servicio de IA: ${code ? `${code} ` : ''}${message}`,
        body,
      )
    }
    return body.data
  }

  return {
    configured: Boolean(opts.baseUrl && opts.token),
    health: () => call<AiHealth>('/health', undefined, 5_000),
    runAgent: (req, o) =>
      call<AgentRunResult>('/agent/run', req, o?.timeoutMs ?? opts.agentTimeoutMs ?? 50_000),
    summarizeMemory: (req) =>
      call<SummarizeMemoryResult>('/memory/summarize', req, opts.agentTimeoutMs ?? 60_000),
    runCopilot: (req) => call<CopilotRunResult>('/copilot/run', req, 60_000),
    async understand(input) {
      const llm = input.llm ?? null
      const b64 = (data: Uint8Array) => Buffer.from(data).toString('base64')
      type Out = { text?: string; description?: string; summary?: string; usage?: MediaUsage }
      let r: Out
      if (input.kind === 'audio') {
        r = await call<Out>(
          '/media/transcribe',
          {
            audio_base64: b64(input.data),
            mime_type: input.mimeType,
            llm,
            transcriber: input.transcriber ?? 'own',
            vocabulary: input.vocabulary ?? [],
          },
          AUDIO_TIMEOUT_MS,
        )
      } else if (input.kind === 'image') {
        r = await call<Out>(
          '/media/describe',
          {
            image_base64: b64(input.data),
            mime_type: input.mimeType,
            caption: input.caption ?? '',
            llm,
            ...(input.maxChars ? { max_chars: input.maxChars } : {}),
          },
          MEDIA_TIMEOUT_MS,
        )
      } else {
        r = await call<Out>(
          '/media/document',
          {
            filename: input.filename,
            ...('text' in input ? { text: input.text } : { pdf_base64: b64(input.pdf) }),
            llm,
            ...(input.maxChars ? { max_chars: input.maxChars } : {}),
          },
          MEDIA_TIMEOUT_MS,
        )
      }
      return { text: r.text ?? r.description ?? r.summary ?? '', usage: r.usage ?? null }
    },
    async toJpeg(image, opts = {}) {
      const r = await call<{ jpeg_base64: string }>('/media/to-jpeg', {
        image_base64: Buffer.from(image).toString('base64'),
        max_side: opts.maxSide ?? 1440,
      })
      return new Uint8Array(Buffer.from(r.jpeg_base64, 'base64'))
    },
    async embeddings(texts, task) {
      const r = await call<{ vectors: number[][] }>('/embeddings', { texts, task })
      return r.vectors
    },
    async chunk(text, o = {}) {
      const r = await call<{ chunks: { index: number; text: string }[] }>('/chunk', {
        text,
        max_chars: o.maxChars ?? 1000,
        overlap: o.overlap ?? 150,
      })
      return r.chunks.sort((a, b) => a.index - b.index).map((c) => c.text)
    },
    extractProperty: (text) => call<Record<string, unknown>>('/extract-property', { text }, 45_000),
    moderateListing: (req) => call<ListingModerationResult>('/moderation/listing', req, 30_000),
    images: createImageClient(call),
    automations: createAutomationsClient(call),
    assist: createAssistClient(call),
    web: createWebClient(call),
  }
}
