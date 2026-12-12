import {
  fieldRulesFor,
  realtimeEventResource,
  redactFields,
  roleCanSee,
  SSE_HEARTBEAT_MS,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { AppDeps, AppEnv } from '../context'
import { AppError } from '../lib/errors'

/**
 * `GET /v1/events` — Server-Sent Events del tenant de la sesión (requiere `requireAuth`,
 * montado bajo /v1). Latido `: ping` cada 25 s. Al cerrar la conexión se libera el LISTEN.
 * Paridad de permisos: cada evento se entrega solo si el rol ve su recurso (matriz de
 * contracts) y con los campos redactados igual que en la API (FIELD_POLICY).
 *
 * tope de conexiones abiertas a la vez por actor (usuario o API key). Cada conexión ocupa
 * memoria y un oyente mientras dure; sin tope, una sola credencial podía abrir miles. Una
 * persona con varias pestañas y dispositivos no llega. Cuenta por proceso.
 */
export const SSE_MAX_PER_ACTOR = 12

export function realtimeRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const open = new Map<string, number>()

  r.get('/events', (c) => {
    const tenantId = c.var.auth.tenant.id
    const role = c.var.auth.role
    const actor = `${tenantId}:${c.var.auth.apiKey?.id ?? c.var.auth.userId}`
    const current = open.get(actor) ?? 0
    if (current >= SSE_MAX_PER_ACTOR) {
      c.header('Retry-After', '30')
      throw new AppError(429, 'RATE_LIMITED', 'Demasiadas conexiones abiertas. Cierra alguna', {
        retryAfter: 30,
      })
    }
    open.set(actor, current + 1)
    let released = false
    const release = () => {
      if (released) return
      released = true
      const left = (open.get(actor) ?? 1) - 1
      if (left > 0) open.set(actor, left)
      else open.delete(actor)
    }
    c.header('Cache-Control', 'no-cache, no-transform')
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      stream.onAbort(release)
      let chain = Promise.resolve()
      const subscribe: typeof deps.realtime.subscribe = async (...args) => {
        try {
          return await deps.realtime.subscribe(...args)
        } catch (err) {
          release()
          throw err
        }
      }
      const unsubscribe = await subscribe(tenantId, (event) => {
        const resource = realtimeEventResource(event.type)
        if (!resource || !roleCanSee(role, resource)) return
        const rules = fieldRulesFor(role, resource)
        const payload = rules ? redactFields(event, rules) : event
        chain = chain
          .then(() =>
            stream.writeSSE({ event: event.type, id: event.id, data: JSON.stringify(payload) }),
          )
          .catch(() => {})
      })
      let live = true
      let wake: (() => void) | null = null
      stream.onAbort(() => {
        live = false
        wake?.()
      })
      // Espera interrumpible: al cerrarse la conexión se libera el LISTEN de inmediato.
      const pause = (ms: number) =>
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, ms)
          wake = () => {
            clearTimeout(t)
            resolve()
          }
        })
      try {
        await stream.writeSSE({ event: 'ready', data: JSON.stringify({ tenantId }) })
        while (live && !stream.aborted && !stream.closed) {
          await pause(SSE_HEARTBEAT_MS)
          if (live && !stream.aborted) await stream.write(': ping\n\n')
        }
      } finally {
        release()
        await unsubscribe()
      }
    })
  })

  return r
}
