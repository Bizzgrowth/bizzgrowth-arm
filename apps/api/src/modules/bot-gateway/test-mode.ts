import { AsyncLocalStorage } from 'node:async_hooks'
import type { MiddlewareHandler } from 'hono'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { conversations, leads } from '../../db/schema'
import { botCtx } from '../messaging/store'
import type { TurnScope } from '../messaging/turn-token'
import type { BotEnv } from './auth'

/*
 * MODO PRUEBA de la pasarela (chat de prueba del módulo del asistente, ASISTENTE-CONFIGURABLE.md
 * §11). Con un `turn_token` de `mode: 'test'` la pasarela ejecuta DE VERDAD lecturas y
 * escrituras —valida el cupo, el propietario, la propiedad activa, la deduplicación…— pero
 * dentro de una transacción que SIEMPRE se deshace: no queda ninguna fila ni evento del outbox
 * (los avisos al propietario/asesor salen del outbox, así que tampoco se envían). El lead y la
 * conversación del turno son FICTICIOS (SEC-27): se crean dentro de esa misma transacción para
 * que las validaciones pasen y desaparecen con ella. La respuesta lleva `simulated: true`.
 *
 * Lo que no pasa por una transacción (enviar un aviso directo) se responde simulado sin
 * ejecutarse (`SIMULATED_ONLY`). El alcance de cada petición viaja en un AsyncLocalStorage que
 * fija `testModeMiddleware`; `runForTurn` es el `run` de todas las rutas (routes/shared.ts).
 */

const store = new AsyncLocalStorage<TurnScope>()

/** Señal interna para deshacer la transacción del modo prueba (nunca sale de este módulo). */
class Rollback extends Error {}

/** Rutas que en modo prueba no se ejecutan (efecto externo directo) y su respuesta simulada. */
const SIMULATED_ONLY: Record<string, Record<string, unknown>> = {
  '/notify-appointment': {
    whatsapp_sent: false,
    meta_whatsapp_sent: false,
    email_sent: false,
    owner_notified: false,
    property_available: true,
  },
}

/** Turno en modo prueba de la petición en curso (o null en producción). */
export function testTurn(): TurnScope | null {
  return store.getStore() ?? null
}

/** Lead y conversación ficticios del turno de prueba, dentro de la transacción que se deshace. */
async function ensureFakeSubjects(tx: Tx, tenantId: string, turn: TurnScope): Promise<void> {
  await tx
    .insert(leads)
    .values({
      id: turn.leadId,
      tenantId,
      // Sin teléfono real: un id de canal propio nunca choca con un cliente de verdad.
      channel: 'messenger',
      channelUserId: `prueba:${turn.leadId}`,
      name: 'Cliente de prueba',
      source: 'whatsapp',
    })
    .onConflictDoNothing()
  await tx
    .insert(conversations)
    .values({ id: turn.conversationId, tenantId, leadId: turn.leadId })
    .onConflictDoNothing()
}

/**
 * Transacción RLS del bot para una ruta de la pasarela. En modo prueba: misma transacción con
 * el lead/conversación ficticios, se ejecuta `fn` y se DESHACE todo antes de responder.
 */
export async function runForTurn<T>(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const turn = testTurn()
  if (!turn) return deps.data.withTenant(botCtx(tenantId), fn)
  let out: { value: T } | null = null
  try {
    await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      await ensureFakeSubjects(tx, tenantId, turn)
      out = { value: await fn(tx) }
      throw new Rollback()
    })
  } catch (err) {
    if (!(err instanceof Rollback)) throw err
  }
  if (!out) throw new Error('modo prueba: la transacción no produjo resultado')
  return (out as { value: T }).value
}

/**
 * Middleware (después de `botAuth`): con un turno `test` fija el alcance de la petición,
 * responde simulado lo que no se puede deshacer y marca toda respuesta JSON con
 * `simulated: true`.
 */
export function testModeMiddleware(): MiddlewareHandler<BotEnv> {
  return async (c, next) => {
    const turn = c.var.bot.turn
    if (turn?.mode !== 'test') return next()
    const route = c.req.path.slice(c.req.path.lastIndexOf('/'))
    const simulated = SIMULATED_ONLY[route]
    if (simulated) return c.json({ success: true, simulated: true, data: simulated })
    await store.run(turn, () => next())
    const type = c.res.headers.get('content-type') ?? ''
    if (!type.includes('application/json')) return
    const body = (await c.res.clone().json()) as unknown
    if (!body || typeof body !== 'object' || Array.isArray(body)) return
    // Hono copia las cabeceras de la respuesta anterior: sin la longitud del cuerpo original.
    c.res.headers.delete('content-length')
    c.res = new Response(JSON.stringify({ ...body, simulated: true }), {
      status: c.res.status,
      headers: c.res.headers,
    })
  }
}
