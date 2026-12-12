import { type ApiWhoami, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import pkg from '../../../package.json' with { type: 'json' }
import type { AppDeps, AppEnv } from '../../context'
import { buildOpenApiDocument } from './openapi'

/*
 * API pública (contrato: packages/contracts/src/public-api.ts).
 *   GET /v1/openapi.json → documento OpenAPI 3.1 (público, sin credencial; se monta ANTES del
 *                          middleware de autenticación de /v1)
 *   GET /v1/whoami       → identidad de la credencial (sesión o API key)
 */

export function openApiRoutes(deps: Pick<AppDeps, 'env'>) {
  const r = new Hono<AppEnv>()
  let cached: ReturnType<typeof buildOpenApiDocument> | null = null
  r.get('/openapi.json', (c) => {
    cached ??= buildOpenApiDocument({
      serverUrl: deps.env.API_PUBLIC_URL.replace(/\/+$/, ''),
      version: pkg.version,
    })
    c.header('Cache-Control', 'public, max-age=300')
    return c.json(cached)
  })
  return r
}

export function whoamiRoutes() {
  const r = new Hono<AppEnv>()
  r.get('/whoami', (c) => {
    const { auth } = c.var
    const data: ApiWhoami = {
      tenant: { id: auth.tenant.id, name: auth.tenant.name, slug: auth.tenant.slug },
      via: auth.apiKey ? 'api_key' : 'session',
      role: auth.role,
      apiKey: auth.apiKey
        ? {
            id: auth.apiKey.id,
            name: auth.apiKey.name,
            scopes: auth.apiKey.scopes,
            rateLimitPerMinute: auth.apiKey.rateLimitPerMinute,
            expiresAt: auth.apiKey.expiresAt?.toISOString() ?? null,
          }
        : null,
    }
    return c.json(ok(data))
  })
  return r
}
