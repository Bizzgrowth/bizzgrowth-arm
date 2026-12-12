import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../../context'
import { contactPhotoVisible } from './avatar-url'

/** Pone en null `lead.avatarUrl` en cualquier nivel (las fotos del equipo no se tocan). */
function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip)
  if (!v || typeof v !== 'object') return v
  const out: Record<string, unknown> = {}
  for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
    out[k] =
      k === 'lead' && child && typeof child === 'object' && !Array.isArray(child)
        ? { ...(strip(child) as Record<string, unknown>), avatarUrl: null }
        : strip(child)
  }
  return out
}

/**
 * Respuestas que incluyen la foto del lead (`lead.avatarUrl`, p. ej. Citas): quien no ve los
 * contactos (solo lectura) y las API keys la reciben en null, la misma regla que Leads y Bandeja
 * (`contactPhotoVisible`).
 */
export function hideLeadPhotos(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next()
    const auth = c.var.auth
    if (!auth || contactPhotoVisible(auth)) return
    if (!(c.res.headers.get('content-type') ?? '').includes('application/json')) return
    const body = (await c.res.clone().json()) as { success?: boolean; data?: unknown }
    if (body?.success !== true) return
    const headers = new Headers(c.res.headers)
    headers.delete('content-length')
    c.res = new Response(JSON.stringify({ ...body, data: strip(body.data) }), {
      status: c.res.status,
      headers,
    })
  }
}
