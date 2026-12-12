import { PROPERTY_MAX_IMAGES } from '@inmobiliaria/contracts'
import { and, count, eq, gte } from 'drizzle-orm'
import { copilotMessages } from '../../db/schema'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import type { CopilotFailure } from './errors'

/*
 * Auditoría M6 y B1 — TOPES del copiloto antes de llamar a la IA (costo y abuso):
 *   - pedidos por persona y por inmobiliaria en las últimas 24 h (ventana móvil): cuentan los
 *     mensajes ATENDIDOS de personas autorizadas (`copilot_messages` `in`/`handled`; el SÍ y el NO
 *     también cuentan, sin IA: el tope es holgado). El consumo de la IA queda en `ai_usage_*` con la
 *     fuente `copilot` (también el borrador de «contéstale»). No entra en los topes
 *     (`messaging/abuse/budget.ts`): esos miden los turnos de los CLIENTES por conversación y pausan
 *     a quien abusa; el copiloto es del equipo y tiene su propio tope;
 *   - largo del texto y de la cita (los mismos 4000 caracteres que acepta el servicio de IA) y
 *     cantidad de fotos por pedido (las de una publicación).
 */

export const COPILOT_DAILY_LIMITS = { member: 150, tenant: 600 } as const
export const COPILOT_MAX_TEXT = 4000
export const COPILOT_MAX_PHOTOS = PROPERTY_MAX_IMAGES

type Deps = Pick<PipelineDeps, 'data'>

/** null = puede seguir; si no, la falla con su código (`daily_limit`) y el mensaje. */
export async function dailyCap(
  deps: Deps,
  a: { tenantId: string; memberId: string; now: Date },
): Promise<CopilotFailure | null> {
  const since = new Date(a.now.getTime() - 24 * 3_600_000)
  const handled = and(
    eq(copilotMessages.tenantId, a.tenantId),
    eq(copilotMessages.direction, 'in'),
    eq(copilotMessages.status, 'handled'),
    gte(copilotMessages.createdAt, since),
  )
  const [tenant, member] = await deps.data.withSystem(
    async (tx) => [
      (await tx.select({ n: count() }).from(copilotMessages).where(handled))[0]?.n ?? 0,
      (
        await tx
          .select({ n: count() })
          .from(copilotMessages)
          .where(and(handled, eq(copilotMessages.memberId, a.memberId)))
      )[0]?.n ?? 0,
    ],
    { readOnly: true },
  )
  if (member > COPILOT_DAILY_LIMITS.member) {
    return {
      code: 'daily_limit',
      message: `Llegaste al tope de pedidos al copiloto por hoy (${COPILOT_DAILY_LIMITS.member} en 24 h). Lo urgente, hazlo en la plataforma; en unas horas sigo atendiéndote.`,
    }
  }
  if (tenant > COPILOT_DAILY_LIMITS.tenant) {
    return {
      code: 'daily_limit',
      message: `La inmobiliaria llegó al tope de pedidos al copiloto por hoy (${COPILOT_DAILY_LIMITS.tenant} en 24 h). Lo urgente, en la plataforma; en unas horas sigo.`,
    }
  }
  return null
}

/** Texto, cita y fotos dentro de los topes (B1). null = bien. */
export function inputTooBig(a: { text: string; photos: number }): CopilotFailure | null {
  if (a.text.length > COPILOT_MAX_TEXT) {
    return {
      code: 'validation',
      message: `Tu mensaje es muy largo (${a.text.length} caracteres; máximo ${COPILOT_MAX_TEXT}). Divídelo o resúmelo y me lo vuelves a enviar. No hice nada.`,
    }
  }
  if (a.photos > COPILOT_MAX_PHOTOS) {
    return {
      code: 'validation',
      message: `Me llegaron ${a.photos} fotos; por pedido recibo máximo ${COPILOT_MAX_PHOTOS}. Envíalas por partes. No hice nada.`,
    }
  }
  return null
}

// la cita (mensaje citado) se recorta a 1.500 caracteres en turn.ts (`COPILOT_HISTORY`).
