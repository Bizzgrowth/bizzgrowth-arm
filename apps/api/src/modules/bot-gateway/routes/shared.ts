import type { FreeSlot, SlotRejectionReason } from '@inmobiliaria/contracts'
import type { Hono } from 'hono'
import type { z } from 'zod'
import type { AppDeps } from '../../../context'
import type { Tx } from '../../../db/client'
import { errors } from '../../../lib/errors'
import { zodIssues } from '../../../middleware/validate'
import { SLOT_REJECTION_MESSAGES } from '../../appointments/agenda'
import type { Slot } from '../../messaging/appointments'
import { propertyNotAvailableError } from '../../messaging/property-availability'
import type { BotEnv } from '../auth'
import { runForTurn } from '../test-mode'

// Piezas comunes de los grupos de rutas del bot-gateway (validación, cuerpo JSON y contexto).

export type BotRouter = Hono<BotEnv>

/** Ayudantes que comparten todos los grupos de rutas (antes, cierres dentro de botGatewayRoutes). */
export interface BotRouteContext {
  deps: AppDeps
  /**
   * Transacción RLS del bot. En un turno de PRUEBA (`mode: 'test'`) todo lo que haga `fn` se
   * deshace al terminar (test-mode.ts): las rutas no necesitan saber en qué modo corren.
   */
  run: <T>(tenantId: string, fn: (tx: Tx) => Promise<T>) => Promise<T>
  now: () => Date
  abs: (urls: string[]) => string[]
}

export function botRouteContext(deps: AppDeps): BotRouteContext {
  return {
    deps,
    run: <T>(tenantId: string, fn: (tx: Tx) => Promise<T>) => runForTurn(deps, tenantId, fn),
    now: () => deps.integrations.clock.now(),
    abs: (urls: string[]) => urls.map((u) => deps.integrations.absoluteUrl(u)),
  }
}

/**
 * 409 que entiende la IA (`error.code` estable + instrucción en `message`). con el estado
 * `reserved` la instrucción es decir que está reservada.
 */
export const propertyUnavailableBody = (status?: string | null) => ({
  success: false as const,
  error: propertyNotAvailableError(status),
})

/**
 * 409 de cupo que entiende la IA: `reason` estable, `alternatives` recalculadas (ofrecer
 * SOLO esas horas) y, si el propietario tiene franjas, `available_slots` en el formato heredado.
 */
export function slotRejectedBody(r: {
  reason: SlotRejectionReason
  alternatives: FreeSlot[]
  requiresApproval?: boolean
  ownerSlots?: Slot[]
}) {
  const taken = r.reason === 'slot_taken'
  const hint = r.alternatives.length
    ? 'Ofrece al cliente SOLO las horas de `alternatives`.'
    : 'No hay cupos libres en el horizonte de la agenda: ofrece que un asesor lo contacte.'
  return {
    success: false as const,
    reason: r.reason,
    error: {
      code: taken ? 'SLOT_TAKEN' : 'SLOT_UNAVAILABLE',
      message: `${SLOT_REJECTION_MESSAGES[r.reason]}. ${hint}`,
    },
    alternatives: r.alternatives,
    ...(r.requiresApproval !== undefined ? { requires_approval: r.requiresApproval } : {}),
    ...(r.ownerSlots?.length ? { available_slots: r.ownerSlots } : {}),
  }
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value)
  if (!r.success) throw errors.validation('Datos inválidos', zodIssues(r.error))
  return r.data
}

export async function jsonBody(c: { req: { json: () => Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw errors.badRequest('JSON inválido')
  }
}

export const num = (v: string | null | undefined) =>
  v === null || v === undefined ? null : Number(v)
