import { assistantTurnTraces } from '../schema'
import type { SeedCtx } from './context'

/**
 * traza de ejemplo de un turno del Empleado IA (la primera conversación: «Pensó 2 s · 1
 * paso ›» bajo su primera respuesta) para los dos tenants: la Bandeja la muestra plegada y las
 * pruebas de RLS tienen filas de ambos. Idempotente (id determinista).
 */
export async function seedAssistantTraces(ctx: SeedCtx) {
  const { tx, t, id, tenantId } = ctx
  await tx
    .insert(assistantTurnTraces)
    .values({
      id: id('assistant-trace:0'),
      tenantId,
      conversationId: id('conversation:0'),
      triggerMessageId: id('conversation:0:msg:0'),
      replyMessageId: id('conversation:0:msg:1'),
      outcome: 'replied',
      durationMs: 2100,
      steps: [
        {
          tool: 'info_inmobiliaria',
          step: 'tenant_info',
          ok: true,
          ms: 180,
          summary: '',
        },
      ],
      reasoning: `Primer mensaje: el cliente busca un inmueble en ${t.city}. Falta saber si es para comprar o arrendar; pregunto eso antes de buscar.`,
    })
    .onConflictDoNothing()
}
