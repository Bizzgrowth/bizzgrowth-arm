import { isApiErrorBody } from '@inmobiliaria/contracts/guards'
import type { z } from 'zod'
import { API_BASE } from './env'

/**
 * Error tipado de la API. Se construye a partir del sobre `{ success: false, error }`
 * o, si la respuesta no lo trae, a partir del estado HTTP.
 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }

  get isUnauthorized() {
    return this.status === 401
  }
  get isForbidden() {
    return this.status === 403
  }
  get isNotFound() {
    return this.status === 404
  }
  get isNetworkError() {
    return this.status === 0
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError

type QueryValue = string | number | boolean | null | undefined
export type QueryParams = Record<string, QueryValue | QueryValue[]>

export interface RequestOptions<S extends z.ZodType | undefined = undefined> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: QueryParams
  /** Esquema Zod para validar `data` del sobre. Recomendado en todas las lecturas. */
  schema?: S
  signal?: AbortSignal
  headers?: HeadersInit
}

type Result<S> = S extends z.ZodType ? z.infer<S> : unknown

const DEFAULT_MESSAGES: Record<number, string> = {
  400: 'La solicitud no es válida',
  401: 'Tu sesión expiró. Inicia sesión de nuevo',
  403: 'No tienes permisos para esta acción',
  404: 'No se encontró el recurso',
  409: 'El recurso entró en conflicto con otro cambio',
  422: 'Hay datos inválidos en el formulario',
  429: 'Demasiadas solicitudes. Intenta en unos segundos',
}

let unauthorizedHandler: ((error: ApiError) => void) | undefined

/** Registra qué hacer ante un 401 (p. ej. limpiar sesión y redirigir a /login). */
export function onUnauthorized(handler: ((error: ApiError) => void) | undefined) {
  unauthorizedHandler = handler
}

export function buildUrl(path: string, query?: QueryParams): string {
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, raw] of Object.entries(query)) {
    const values = Array.isArray(raw) ? raw : [raw]
    for (const v of values) {
      if (v === undefined || v === null || v === '') continue
      params.append(key, String(v))
    }
  }
  const qs = params.toString()
  return qs ? `${url}?${qs}` : url
}

function isEnvelope(json: unknown): json is { success: boolean; data?: unknown } {
  return typeof json === 'object' && json !== null && 'success' in json
}

/**
 * Petición a la API con cookies de sesión. Devuelve `data` del sobre `{ success: true, data }`
 * (validado con `schema` si se pasa) o lanza `ApiError`.
 */
export async function apiRequest<S extends z.ZodType | undefined = undefined>(
  path: string,
  options: RequestOptions<S> = {},
): Promise<Result<S>> {
  const { method = 'GET', body, query, schema, signal, headers } = options
  const init: RequestInit = {
    method,
    credentials: 'include',
    headers: { Accept: 'application/json', ...headers },
    signal,
  }
  if (body !== undefined) {
    if (body instanceof FormData) {
      init.body = body
    } else {
      init.body = JSON.stringify(body)
      init.headers = { 'Content-Type': 'application/json', ...init.headers }
    }
  }

  let res: Response
  try {
    res = await fetch(buildUrl(path, query), init)
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError(0, 'NETWORK_ERROR', 'No se pudo conectar con el servidor')
  }

  if (res.status === 204) return undefined as Result<S>

  const json: unknown = await res.json().catch(() => null)

  if (!res.ok || (isEnvelope(json) && json.success === false)) {
    const error = isApiErrorBody(json)
      ? new ApiError(res.status, json.error.code, json.error.message, json.error.details)
      : new ApiError(
          res.status,
          `HTTP_${res.status}`,
          DEFAULT_MESSAGES[res.status] ?? 'Ocurrió un error inesperado',
        )
    if (error.isUnauthorized) unauthorizedHandler?.(error)
    throw error
  }

  if (!isEnvelope(json) || !('data' in json)) {
    throw new ApiError(res.status, 'INVALID_RESPONSE', 'Respuesta inesperada del servidor')
  }
  if (!schema) return json.data as Result<S>
  const result = schema.safeParse(json.data)
  if (!result.success) {
    // En desarrollo se muestra QUÉ campo no cumple el contrato (antes fallaba en silencio).
    if (import.meta.env.DEV)
      console.error('[api] respuesta fuera de contrato', path, result.error.issues)
    throw new ApiError(
      res.status,
      'INVALID_RESPONSE',
      'La respuesta del servidor no tiene el formato esperado',
      result.error.issues,
    )
  }
  return result.data as Result<S>
}

type Opts<S extends z.ZodType | undefined> = Omit<RequestOptions<S>, 'method' | 'body'>

/** Atajos por método. */
export const api = {
  get: <S extends z.ZodType | undefined = undefined>(path: string, opts?: Opts<S>) =>
    apiRequest<S>(path, { ...opts, method: 'GET' }),
  post: <S extends z.ZodType | undefined = undefined>(
    path: string,
    body?: unknown,
    opts?: Opts<S>,
  ) => apiRequest<S>(path, { ...opts, method: 'POST', body }),
  put: <S extends z.ZodType | undefined = undefined>(
    path: string,
    body?: unknown,
    opts?: Opts<S>,
  ) => apiRequest<S>(path, { ...opts, method: 'PUT', body }),
  patch: <S extends z.ZodType | undefined = undefined>(
    path: string,
    body?: unknown,
    opts?: Opts<S>,
  ) => apiRequest<S>(path, { ...opts, method: 'PATCH', body }),
  delete: <S extends z.ZodType | undefined = undefined>(path: string, opts?: Opts<S>) =>
    apiRequest<S>(path, { ...opts, method: 'DELETE' }),
}
