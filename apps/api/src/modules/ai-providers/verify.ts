import { AI_PROVIDER_LABELS, type AiProvider } from '@inmobiliaria/contracts'
import { type HttpFetch, readBody, request } from '../../integrations/http'
import { DEFAULT_BASE_URLS, type LiveModel } from './catalog'

/*
 * Verificación REAL de modelos: que un proveedor LISTE un modelo no significa que
 * responda con esta clave (Google lista los gemini-2.5 pero da 404 «no longer available to new
 * users»). Cada modelo se prueba con la llamada más barata posible (una palabra, 1 a 16 tokens
 * de salida), de 5 en 5 y con plazo de 8 s. Nunca se registra ni devuelve la clave ni el cuerpo
 * crudo del proveedor: el motivo es un texto propio o un resumen saneado de su mensaje.
 */

export const PROBE_TIMEOUT_MS = 8_000
export const PROBE_CONCURRENCY = 5
const ANTHROPIC_VERSION = '2023-06-01'

export interface ModelCheck {
  /** `undefined` = no se pudo verificar (plazo, red, límite de consultas). */
  available: boolean | undefined
  reason?: string
}

function probeRequest(
  provider: AiProvider,
  model: string,
  apiKey: string,
): { url: string; headers: Record<string, string>; json: unknown } {
  const base = DEFAULT_BASE_URLS[provider].replace(/\/+$/, '')
  if (provider === 'gemini') {
    return {
      url: `${base}/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'x-goog-api-key': apiKey },
      json: {
        contents: [{ role: 'user', parts: [{ text: 'ok' }] }],
        generationConfig: { maxOutputTokens: 4 },
      },
    }
  }
  if (provider === 'anthropic') {
    return {
      url: `${base}/messages`,
      headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
      json: { model, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] },
    }
  }
  const tokens = provider === 'openai' ? { max_completion_tokens: 16 } : { max_tokens: 1 }
  return {
    url: `${base}/chat/completions`,
    headers: { Authorization: `Bearer ${apiKey}` },
    json: { model, messages: [{ role: 'user', content: 'ok' }], ...tokens },
  }
}

/** Mensaje del proveedor, sin la clave, en una línea y recortado. */
function providerMessage(body: unknown, apiKey: string): string {
  let msg = ''
  if (body && typeof body === 'object') {
    const err = (body as { error?: unknown }).error
    if (typeof err === 'string') msg = err
    else if (err && typeof err === 'object') {
      const m = (err as { message?: unknown }).message
      if (typeof m === 'string') msg = m
    }
  } else if (typeof body === 'string') msg = body
  return msg.split(apiKey).join('***').replace(/\s+/g, ' ').trim().slice(0, 140)
}

function explain(provider: AiProvider, status: number, msg: string): ModelCheck {
  const name = AI_PROVIDER_LABELS[provider]
  if (/no longer available/i.test(msg)) {
    return { available: false, reason: `${name} ya no lo ofrece a cuentas nuevas` }
  }
  if (/interactions api/i.test(msg)) {
    return {
      available: false,
      reason: 'Solo funciona con otra API (Interactions): no sirve para conversar',
    }
  }
  if (status === 404 || status === 400 || status === 403) {
    const detail = msg ? `: ${msg}` : ''
    return {
      available: false,
      reason:
        status === 403
          ? `La clave no tiene permiso para este modelo${detail}`
          : `${name} no lo acepta con esta clave${detail}`,
    }
  }
  if (status === 429) {
    return { available: undefined, reason: `${name} limitó las consultas: no se pudo verificar` }
  }
  return { available: undefined, reason: `No se pudo verificar (${name} respondió ${status})` }
}

/** Prueba un modelo con una llamada mínima. Nunca lanza. */
export async function probeModel(
  fetchFn: HttpFetch,
  provider: AiProvider,
  model: string,
  apiKey: string,
): Promise<ModelCheck> {
  const req = probeRequest(provider, model, apiKey)
  let res: Response
  try {
    res = await request(fetchFn, AI_PROVIDER_LABELS[provider], req.url, {
      headers: { Accept: 'application/json', ...req.headers },
      json: req.json,
      timeoutMs: PROBE_TIMEOUT_MS,
    })
  } catch {
    return { available: undefined, reason: 'No se pudo verificar (sin respuesta a tiempo)' }
  }
  const body = await readBody(res).catch(() => null)
  if (res.ok) return { available: true }
  return explain(provider, res.status, providerMessage(body, apiKey))
}

/** Prueba todos los modelos de a `PROBE_CONCURRENCY` y devuelve la lista con `available`/`reason`. */
export async function verifyModels(
  fetchFn: HttpFetch,
  provider: AiProvider,
  apiKey: string,
  models: LiveModel[],
): Promise<LiveModel[]> {
  const out: LiveModel[] = new Array(models.length)
  let next = 0
  const worker = async () => {
    while (next < models.length) {
      const i = next++
      const m = models[i] as LiveModel
      const check = await probeModel(fetchFn, provider, m.id, apiKey)
      out[i] = {
        ...m,
        available: check.available,
        ...(check.reason ? { reason: check.reason } : {}),
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, models.length) }, worker))
  return out
}
