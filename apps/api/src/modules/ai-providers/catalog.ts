import { AI_PROVIDER_LABELS, type AiProvider } from '@inmobiliaria/contracts'
import { type HttpFetch, readBody, request } from '../../integrations/http'

/*
 * Llamadas EN VIVO a cada proveedor de IA: listado de modelos
 * (también sirve para validar la clave) y saldo. Nunca se registra ni devuelve la clave, ni el
 * cuerpo de la respuesta del proveedor: los fallos vuelven como `ProviderCallError` con un tipo
 * y un texto propio en español.
 *
 *   DeepSeek   GET {base}/models · GET {base}/user/balance          (Bearer)
 *   OpenAI     GET {base}/models (solo los de chat)                  (Bearer)
 *   Anthropic  GET {base}/models?limit=1000 (paginado)               (x-api-key + anthropic-version)
 *   Gemini     GET {base}/models?pageSize=1000 (con generateContent) (x-goog-api-key, nunca en la URL)
 *
 * `base` = SIEMPRE la dirección oficial y fija de cada proveedor (SSRF: la clave viaja a esa
 * dirección; no hay direcciones libres). La cadena del turno envía `base_url: null` y la IA usa
 * también la oficial.
 */

export const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  deepseek: 'https://api.deepseek.com',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
}

const ANTHROPIC_VERSION = '2023-06-01'
const TIMEOUT_MS = 10_000
const MAX_PAGES = 5

export type ProviderCallErrorKind = 'auth' | 'rate_limit' | 'no_balance' | 'server' | 'network'

/** Fallo de una llamada al proveedor (mensaje propio, sin la respuesta del proveedor). */
export class ProviderCallError extends Error {
  constructor(
    public readonly kind: ProviderCallErrorKind,
    message: string,
    public readonly status: number,
  ) {
    super(message)
    this.name = 'ProviderCallError'
  }
}

export interface LiveModel {
  id: string
  label: string
  /** Resultado de la llamada de prueba: `undefined` = no se pudo verificar. */
  available?: boolean
  /** Motivo (resumido, sin la clave) cuando no está disponible o no se pudo verificar. */
  reason?: string
}

export interface LiveBalance {
  available: boolean
  balances: { currency: string; total: number; granted: number; toppedUp: number }[]
}

/** Saldo que NO se puede consultar con una clave normal (y dónde verlo). */
export const BALANCE_UNSUPPORTED: Record<
  Exclude<AiProvider, 'deepseek'>,
  { reason: string; alternative: string }
> = {
  openai: {
    reason: 'OpenAI no muestra el saldo con una clave normal de la API.',
    alternative:
      'Míralo en platform.openai.com › Billing. A futuro: la API de costos de la organización (Usage/Costs API) con una clave de administrador.',
  },
  anthropic: {
    reason: 'Anthropic no muestra el saldo con una clave normal de la API.',
    alternative:
      'Míralo en la consola de Claude › Billing. A futuro: la API de uso y costos (Usage & Cost Admin API) con una clave de administrador.',
  },
  gemini: {
    reason: 'Google no muestra el saldo de Gemini con una clave de la API.',
    alternative:
      'Míralo en Google AI Studio › Uso y facturación o en Google Cloud Billing (los cargos van a la cuenta de facturación del proyecto).',
  },
}

function authHeaders(provider: AiProvider, apiKey: string): Record<string, string> {
  if (provider === 'anthropic')
    return { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION }
  if (provider === 'gemini') return { 'x-goog-api-key': apiKey }
  return { Authorization: `Bearer ${apiKey}` }
}

const trimBase = (base: string) => base.replace(/\/+$/, '')

function failure(provider: AiProvider, status: number): ProviderCallError {
  const name = AI_PROVIDER_LABELS[provider]
  if (status === 401 || status === 403) {
    return new ProviderCallError(
      'auth',
      `${name} rechazó la clave: no es válida, venció o no tiene permiso`,
      status,
    )
  }
  if (status === 402) {
    return new ProviderCallError('no_balance', `${name} dice que la cuenta no tiene saldo`, status)
  }
  if (status === 429) {
    return new ProviderCallError(
      'rate_limit',
      `${name} limitó las consultas por ahora; intenta en un momento`,
      status,
    )
  }
  return new ProviderCallError('server', `${name} no respondió bien (error ${status})`, status)
}

async function getJson(
  fetchFn: HttpFetch,
  provider: AiProvider,
  url: string,
  apiKey: string,
): Promise<Record<string, unknown>> {
  let res: Response
  try {
    res = await request(fetchFn, AI_PROVIDER_LABELS[provider], url, {
      headers: { Accept: 'application/json', ...authHeaders(provider, apiKey) },
      timeoutMs: TIMEOUT_MS,
    })
  } catch {
    throw new ProviderCallError(
      'network',
      `No se pudo conectar con ${AI_PROVIDER_LABELS[provider]}`,
      0,
    )
  }
  const body = await readBody(res).catch(() => null)
  if (!res.ok) throw failure(provider, res.status)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ProviderCallError(
      'server',
      `${AI_PROVIDER_LABELS[provider]} respondió algo inesperado`,
      res.status,
    )
  }
  return body as Record<string, unknown>
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number.parseFloat(str(v))
  return Number.isFinite(n) ? n : 0
}
const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    : []

/** Modelos de OpenAI que NO son de chat (audio, imagen, embeddings, moderación…). */
const OPENAI_NOT_CHAT =
  /(audio|realtime|transcribe|tts|whisper|dall-e|image|embedding|moderation|search|instruct|davinci|babbage|codex|computer-use|sora)/i
const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/i
/**
 * Modelos de Gemini que no sirven para el asistente de texto con una
 * clave nueva): imagen (`*-image*`, `nano-banana*`), música (`lyria*`), voz (`*-tts*`, `live`,
 * `audio`), transcripción (`*transcribe*`), robótica, computer use, los que solo aceptan la
 * Interactions API (`omni`, `antigravity`, `deep-research`), `gemma` (no sigue bien las
 * instrucciones de formato), `genie` y `decision`.
 */
export const GEMINI_NOT_CHAT =
  /(embedding|imagen|veo|tts|image|nano-banana|lyria|aqa|live|audio|transcribe|learnlm|robotics|computer-use|omni|antigravity|deep-research|gemma|genie|decision)/i

function uniqueSorted(models: LiveModel[]): LiveModel[] {
  const seen = new Map<string, LiveModel>()
  for (const m of models) if (m.id && !seen.has(m.id)) seen.set(m.id, m)
  return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id))
}

/** Modelos de texto/chat disponibles para la clave (valida la clave de paso). */
export async function listLiveModels(
  fetchFn: HttpFetch,
  provider: AiProvider,
  apiKey: string,
): Promise<LiveModel[]> {
  const base = trimBase(DEFAULT_BASE_URLS[provider])
  if (provider === 'anthropic') {
    const out: LiveModel[] = []
    let after: string | null = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const qs = new URLSearchParams({ limit: '1000' })
      if (after) qs.set('after_id', after)
      const body = await getJson(fetchFn, provider, `${base}/models?${qs}`, apiKey)
      for (const m of list(body.data)) {
        out.push({ id: str(m.id), label: str(m.display_name) || str(m.id) })
      }
      after = body.has_more === true ? str(body.last_id) || null : null
      if (!after) break
    }
    return uniqueSorted(out)
  }
  if (provider === 'gemini') {
    const out: LiveModel[] = []
    let token: string | null = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const qs = new URLSearchParams({ pageSize: '1000' })
      if (token) qs.set('pageToken', token)
      const body = await getJson(fetchFn, provider, `${base}/models?${qs}`, apiKey)
      for (const m of list(body.models)) {
        const methods = Array.isArray(m.supportedGenerationMethods)
          ? (m.supportedGenerationMethods as unknown[])
          : []
        const id = str(m.name).replace(/^models\//, '')
        if (!methods.includes('generateContent') || GEMINI_NOT_CHAT.test(id)) continue
        out.push({ id, label: str(m.displayName) || id })
      }
      token = str(body.nextPageToken) || null
      if (!token) break
    }
    return uniqueSorted(out)
  }
  const body = await getJson(fetchFn, provider, `${base}/models`, apiKey)
  const models = list(body.data).map((m) => ({ id: str(m.id), label: str(m.id) }))
  if (provider === 'openai') {
    return uniqueSorted(models.filter((m) => OPENAI_CHAT.test(m.id) && !OPENAI_NOT_CHAT.test(m.id)))
  }
  return uniqueSorted(models)
}

/** Saldo en vivo de DeepSeek (`GET /user/balance`). */
export async function deepseekBalance(fetchFn: HttpFetch, apiKey: string): Promise<LiveBalance> {
  const base = trimBase(DEFAULT_BASE_URLS.deepseek)
  const body = await getJson(fetchFn, 'deepseek', `${base}/user/balance`, apiKey)
  return {
    available: body.is_available === true,
    balances: list(body.balance_infos).map((b) => ({
      currency: str(b.currency).slice(0, 10) || '—',
      total: num(b.total_balance),
      granted: num(b.granted_balance),
      toppedUp: num(b.topped_up_balance),
    })),
  }
}
