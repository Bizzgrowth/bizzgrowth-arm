import type { MiddlewareHandler } from 'hono'
import type { AppEnv, AuthContext } from '../context'
import type { StorageService } from '../integrations/storage'
import { type MediaSigner, signPrivateMediaInJson } from '../lib/media-access'

/**
 * `/v1/*`: en las respuestas JSON, las URLs de archivos PRIVADOS de `/media` (adjuntos de
 * escalaciones, multimedia de WhatsApp, documentos, originales de logo/avatar) que el actor
 * puede leer salen firmadas (`?exp=&sig=`, `lib/media-access.ts`). Así se abren sin depender
 * de la cookie (pestaña nueva, descarga, API key) y caducan solas. Lo que el actor no puede leer
 * queda sin firma (→ 404). Se registra ANTES de `redactResponse` para actuar sobre la respuesta
 * ya recortada.
 */
export function signPrivateMedia(
  storage: Pick<StorageService, 'driver'>,
  signer: MediaSigner,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next()
    if (storage.driver !== 'local') return
    const auth = c.var.auth as AuthContext | undefined
    if (!auth || c.res.status >= 300) return
    if (!(c.res.headers.get('content-type') ?? '').includes('application/json')) return
    const text = await c.res.clone().text()
    const signed = signPrivateMediaInJson(text, signer, {
      tenantId: auth.tenant.id,
      userId: auth.userId,
      role: auth.role,
    })
    if (signed === text) return
    const headers = new Headers(c.res.headers)
    headers.delete('content-length')
    // Sin mezclar con las cabeceras anteriores (Hono re-copiaría un Content-Length viejo).
    const status = c.res.status
    c.res = undefined
    c.res = new Response(signed, { status, headers })
  }
}
