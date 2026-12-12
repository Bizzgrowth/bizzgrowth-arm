import {
  API_ROUTE_POLICIES,
  apiKeyScopesAllow,
  decideAccess,
  externalRouteGroup,
  fieldRulesFor,
  type Permission,
  PLATFORM_ROUTE_POLICIES,
  permissionResource,
  publicApiOperationForRoute,
  type Resource,
  redactFields,
  routePermission,
  routePolicyKey,
} from '@inmobiliaria/contracts'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { matchedRoutes } from 'hono/route'
import type { AppEnv, AuthContext } from '../context'
import { AppError, errors } from '../lib/errors'
import { assertStrictPublicBody } from './public-api-body'

/*
 * AUTORIZACIÓN CENTRAL de /v1 (matriz de packages/contracts: permissions.ts + route-policies.ts).
 *
 *  1. Se resuelve la ruta que va a responder (patrón de Hono, p. ej. `GET /v1/leads/:id`).
 *  2. Ruta inexistente o sin permiso declarado → 404 genérico.
 *  3. API key: la ruta debe estar en `PUBLIC_API_OPERATIONS` (si no → 404, como si no existiera),
 *     el scope debe cubrirla (si no → 403 genérico) y el cuerpo no puede traer campos que la
 *     operación no declara (400 "Campo no reconocido", `public-api-body.ts`).
 *  4. Rol (o rol efectivo de la API key): `decideAccess` → `hidden` = 404 genérico (el actor no
 *     ve el recurso), `forbidden` = 403 genérico (lo ve pero no puede hacer la acción).
 *  5. Deja en el contexto el permiso y el recurso de la ruta (para redactar la respuesta).
 *
 * Los mensajes de 403/404 son SIEMPRE los mismos (ver middleware/error-handler.ts): no nombran
 * roles, permisos ni si el recurso existe.
 */

/** Ruta registrada que responderá a la petición (la primera con método concreto). */
export function resolveEndpoint(c: Context): { method: string; pattern: string } | null {
  for (const route of matchedRoutes(c)) {
    if (route.method === 'ALL') continue
    return { method: route.method, pattern: route.path }
  }
  return null
}

declare module 'hono' {
  interface ContextVariableMap {
    /** Permiso declarado de la ruta (lo fija `authorizeRoute`). */
    routePermission: Permission
    /** Recurso de la ruta (para la redacción de campos). */
    routeResource: Resource
    /** Patrón de la ruta resuelta (`/v1/leads/:id`), para auditoría sin ids. */
    routePattern: string
  }
}

export function authorizeRoute(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const endpoint = resolveEndpoint(c)
    if (!endpoint) throw errors.notFound()
    c.set('routePattern', endpoint.pattern)
    const permission = routePermission(endpoint.method, endpoint.pattern)
    if (!permission) {
      // `assertRoutePolicies` impide arrancar así; defensa en profundidad (deny by default).
      c.var.log.error(
        { route: routePolicyKey(endpoint.method, endpoint.pattern) },
        'ruta sin permiso',
      )
      throw errors.notFound()
    }
    const auth = c.var.auth
    if (auth.apiKey) {
      const op = publicApiOperationForRoute(endpoint.method, endpoint.pattern)
      if (!op) throw errors.notFound()
      if (!apiKeyScopesAllow(auth.apiKey.scopes, op.scope)) throw errors.forbidden()
      await assertStrictPublicBody(c, op)
    }
    const decision = decideAccess(auth.role, permission)
    if (decision === 'hidden') throw errors.notFound()
    if (decision === 'forbidden') throw errors.forbidden()
    c.set('routePermission', permission)
    c.set('routeResource', permissionResource(permission))
    await next()
  }
}

/**
 * Redacción de campos por actor (FIELD_POLICY) y, con API key, SOLO los campos del contrato
 * público de la operación (lo que no está en el esquema se descarta). Solo respuestas JSON
 * exitosas; los errores ya son genéricos.
 */
export function redactResponse(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next()
    const auth = c.var.auth as AuthContext | undefined
    const resource = c.get('routeResource') as Resource | undefined
    if (!auth || !resource) return
    const rules = fieldRulesFor(auth.role, resource)
    const endpoint = auth.apiKey ? resolveEndpoint(c) : null
    const op = endpoint ? publicApiOperationForRoute(endpoint.method, endpoint.pattern) : null
    if (!rules && !op) return
    const type = c.res.headers.get('content-type') ?? ''
    if (!type.includes('application/json') || c.res.status >= 300) return
    const body = (await c.res.clone().json()) as { success?: boolean; data?: unknown }
    if (body?.success !== true) return
    let data = body.data
    if (op) {
      const parsed = op.response.safeParse(data)
      if (!parsed.success) {
        // Fallar cerrado: nunca devolver por API key algo fuera del contrato publicado.
        c.var.log.error(
          { op: op.id, issues: parsed.error.issues.slice(0, 5) },
          'respuesta fuera del contrato público',
        )
        throw new AppError(500, 'INTERNAL_ERROR', 'Error interno del servidor')
      }
      data = parsed.data
    }
    if (rules) data = redactFields(data, rules)
    const headers = new Headers(c.res.headers)
    headers.delete('content-length')
    c.res = new Response(JSON.stringify({ ...body, data }), { status: c.res.status, headers })
  }
}

/**
 * Comprueba que TODA ruta registrada declare su permiso: las de /v1 en `API_ROUTE_POLICIES`, las
 * de /platform en `PLATFORM_ROUTE_POLICIES` y el resto en un grupo de `EXTERNAL_ROUTE_GROUPS`.
 * Lanza al arrancar si falta alguna (y si las tablas tienen entradas de rutas que ya no existen). Devuelve las rutas verificadas.
 */
export function assertRoutePolicies(app: Hono<AppEnv>): { method: string; path: string }[] {
  const endpoints = new Map<string, { method: string; path: string }>()
  for (const r of app.routes) {
    if (r.method === 'ALL') continue
    endpoints.set(routePolicyKey(r.method, r.path), { method: r.method, path: r.path })
  }
  const missing: string[] = []
  for (const [key, r] of endpoints) {
    // Consola de plataforma: cada ruta declara su permiso propio (PLATFORM_ROUTE_POLICIES).
    if (r.path.startsWith('/platform/')) {
      if (!PLATFORM_ROUTE_POLICIES[key]) missing.push(key)
      continue
    }
    if (externalRouteGroup(r.path)) continue
    if (!API_ROUTE_POLICIES[key]) missing.push(key)
  }
  const stale = [
    ...Object.keys(API_ROUTE_POLICIES),
    ...Object.keys(PLATFORM_ROUTE_POLICIES),
  ].filter((k) => !endpoints.has(k))
  if (missing.length || stale.length) {
    throw new Error(
      [
        missing.length
          ? `Rutas sin permiso declarado en packages/contracts/src/route-policies.ts: ${missing.join(', ')}`
          : '',
        stale.length ? `Permisos declarados de rutas inexistentes: ${stale.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    )
  }
  return [...endpoints.values()]
}
