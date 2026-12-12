import type { Env } from '../../config/env'
import { AppError } from '../../lib/errors'

/*
 * Cliente mínimo del servicio de IA interno (`apps/ai`) para el chat del dashboard.
 * `X-Internal-Token` en cada llamada; sobre `{ success, data | error }`.
 *   503 AI_NOT_CONFIGURED → 503 INTEGRATION_NOT_CONFIGURED ("La IA no está configurada")
 *   caído / tiempo agotado → 503 SERVICE_UNAVAILABLE
 *   otro error            → 502 UPSTREAM_ERROR
 */

export interface DashboardSqlResult {
  sql: string | null
  explanation: string
}

export interface DashboardAnswerResult {
  answer: string
}

export async function callAi<T>(
  env: Pick<Env, 'AI_SERVICE_URL' | 'AI_INTERNAL_TOKEN'>,
  path: string,
  body: unknown,
  timeoutMs = 30_000,
): Promise<T> {
  let res: Response
  try {
    res = await fetch(new URL(path, env.AI_SERVICE_URL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Token': env.AI_INTERNAL_TOKEN },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw new AppError(503, 'SERVICE_UNAVAILABLE', 'El asistente de IA no está disponible')
  }
  type Envelope = { success?: boolean; data?: T; error?: { code?: string } }
  const payload = (await res.json().catch(() => null)) as Envelope | null
  if (res.ok && payload?.success && payload.data !== undefined) return payload.data
  if (res.status === 503 && payload?.error?.code === 'AI_NOT_CONFIGURED') {
    throw new AppError(503, 'INTEGRATION_NOT_CONFIGURED', 'La IA no está configurada')
  }
  throw new AppError(502, 'UPSTREAM_ERROR', 'El asistente de IA falló. Intenta de nuevo')
}

/** `GET /health` del servicio de IA (sin token). */
export async function aiHealth(
  env: Pick<Env, 'AI_SERVICE_URL'>,
  timeoutMs = 3000,
): Promise<{ reachable: boolean; configured: boolean }> {
  try {
    const res = await fetch(new URL('/health', env.AI_SERVICE_URL), {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return { reachable: false, configured: false }
    const body = (await res.json()) as { data?: { ai_configured?: boolean } }
    return { reachable: true, configured: Boolean(body.data?.ai_configured) }
  } catch {
    return { reachable: false, configured: false }
  }
}
