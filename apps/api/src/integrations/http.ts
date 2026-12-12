/**
 * Cliente HTTP común de las integraciones (WhatsApp, IA, Wasi, Notion…).
 * Todas reciben `fetch` inyectable: en pruebas se sustituye por un doble que registra las
 * peticiones y devuelve respuestas simuladas (sin red).
 */
export type HttpFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** Error de un servicio externo: estado HTTP (0 = red/timeout) y cuerpo recortado. */
export class UpstreamError extends Error {
  constructor(
    public readonly service: string,
    public readonly status: number,
    message: string,
    public readonly body?: unknown,
  ) {
    super(message)
    this.name = 'UpstreamError'
  }

  /** Falla transitoria (red, timeout, 429 o 5xx): conviene reintentar. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500
  }
}

export interface RequestOptions {
  method?: string
  headers?: Record<string, string>
  json?: unknown
  body?: RequestInit['body']
  timeoutMs?: number
}

function truncate(text: string, max = 300): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Petición con timeout; lanza `UpstreamError` en red/timeout. Devuelve la respuesta cruda. */
export async function request(
  fetchFn: HttpFetch,
  service: string,
  url: string,
  opts: RequestOptions = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...opts.headers }
  let body = opts.body
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.json)
  }
  try {
    return await fetchFn(url, {
      method: opts.method ?? (body === undefined ? 'GET' : 'POST'),
      headers,
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
    })
  } catch (err) {
    // Un error ya clasificado (p. ej. respuesta demasiado grande de `boundedFetch`) se conserva.
    if (err instanceof UpstreamError) throw err
    const reason = err instanceof Error ? err.message : String(err)
    throw new UpstreamError(service, 0, `${service}: sin respuesta (${reason})`)
  }
}

/** Lee el cuerpo como JSON si se puede; si no, como texto. */
export async function readBody(res: Response): Promise<unknown> {
  const text = await res.text()
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/** Petición que exige 2xx y devuelve el JSON; si no, `UpstreamError` con el cuerpo. */
export async function requestJson<T = unknown>(
  fetchFn: HttpFetch,
  service: string,
  url: string,
  opts: RequestOptions = {},
): Promise<T> {
  const res = await request(fetchFn, service, url, opts)
  const body = await readBody(res)
  if (!res.ok) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body ?? '')
    throw new UpstreamError(
      service,
      res.status,
      `${service} respondió ${res.status}: ${truncate(detail)}`,
      body,
    )
  }
  return body as T
}

/** Lee el cuerpo como bytes y corta en cuanto supera `max` (sin cargar el resto). */
export async function readLimited(
  res: Response,
  max: number,
  tooBig: () => Error,
): Promise<Uint8Array> {
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer())
    if (all.byteLength > max) throw tooBig()
    return all
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      throw tooBig()
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/** Descarga binaria (con límite de tamaño). */
export async function download(
  fetchFn: HttpFetch,
  service: string,
  url: string,
  opts: { headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number } = {},
): Promise<{ data: Uint8Array; mimeType: string }> {
  const res = await request(fetchFn, service, url, {
    headers: opts.headers,
    timeoutMs: opts.timeoutMs ?? 30_000,
  })
  if (!res.ok) {
    throw new UpstreamError(service, res.status, `${service}: descarga falló (${res.status})`)
  }
  // SEC-26: el límite se aplica ANTES de tener el archivo en memoria: primero por
  // `content-length` y después contando mientras llega (se corta al pasarlo).
  const max = opts.maxBytes ?? 25 * 1024 * 1024
  const tooBig = () => new UpstreamError(service, 413, `${service}: archivo demasiado grande`)
  const declared = Number(res.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined)
    throw tooBig()
  }
  const buf = await readLimited(res, max, tooBig)
  const mimeType = (res.headers.get('content-type') ?? 'application/octet-stream')
    .split(';')[0]
    ?.trim()
  return { data: buf, mimeType: mimeType || 'application/octet-stream' }
}

/**
 * `fetch` acotado para proveedores con host fijo (Wasi, Notion; SEC-50): NO sigue redirecciones
 * (un 3xx vuelve como respuesta y el cliente lo trata como error, sin reintento: el token de
 * Wasi va en la URL y una redirección podría llevar la petición a otro host o a la red interna)
 * y la respuesta se corta en `maxBytes` antes de tenerla entera en memoria.
 */
export function boundedFetch(fetchFn: HttpFetch, service: string, maxBytes: number): HttpFetch {
  const tooBig = () => new UpstreamError(service, 413, `${service}: respuesta demasiado grande`)
  return async (input, init) => {
    const res = await fetchFn(input, { ...init, redirect: 'manual' })
    const declared = Number(res.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => undefined)
      throw tooBig()
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined)
      return new Response(null, { status: res.status, statusText: res.statusText })
    }
    const data = await readLimited(res, maxBytes, tooBig)
    return new Response(data.byteLength ? data : null, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    })
  }
}

/** Mensaje de error legible (sin trazas) para guardar en BD/logs. */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return truncate(err.message, 500)
  return truncate(String(err), 500)
}
