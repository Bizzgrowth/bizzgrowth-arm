import { copilotTurnTraces } from '../../db/schema'
import { collectSteps, type StepNote } from '../../lib/step-trace'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import type { CopilotChat, MemberRow } from './gate'

/*
 * TRAZA DE LA IA de cada pedido al copiloto (regla E5: «hasta el tool calling, como en los
 * chats normales»). `withTurnTrace` abre el recolector de pasos (lib/step-trace.ts) mientras se
 * atiende el pedido de una persona YA reconocida y, al terminar (también si falló), guarda una fila
 * de solo agregar en `copilot_turn_traces` ligada al id del pedido en WhatsApp. La Bandeja ›
 * Copiloto la muestra plegada bajo el pedido (history-trace.ts). Solo metadatos.
 */

type Deps = Pick<PipelineDeps, 'data' | 'logger'>

export async function withTurnTrace<T>(
  deps: Deps,
  a: {
    tenantId: string
    chat: Pick<CopilotChat, 'chat'>
    member: Pick<MemberRow, 'id'>
    requestId: string | null
  },
  fn: () => Promise<T>,
): Promise<T> {
  return collectSteps(fn, async (notes, durationMs) => {
    if (!notes.length) return
    await saveTrace(deps, { ...a, notes, durationMs })
  })
}

async function saveTrace(
  deps: Deps,
  a: {
    tenantId: string
    chat: Pick<CopilotChat, 'chat'>
    member: Pick<MemberRow, 'id'>
    requestId: string | null
    notes: StepNote[]
    durationMs: number
  },
) {
  // Descartado por el filtro antes del turno (límite por minuto, sin permisos): no hay mensaje
  // guardado de ese pedido, la traza se ve suelta en el hilo.
  const filtered = a.notes.every((n) => n.step === 'copilot_ignored')
  try {
    await deps.data.withSystem((tx) =>
      tx.insert(copilotTurnTraces).values({
        tenantId: a.tenantId,
        chat: a.chat.chat,
        memberId: a.member.id,
        requestId: a.requestId || null,
        kind: filtered ? 'filtered' : 'turn',
        trace: { steps: a.notes },
        durationMs: Math.max(0, Math.round(a.durationMs)),
      }),
    )
  } catch (err) {
    deps.logger.warn({ err: String(err), copilot: true }, 'copiloto: no se guardó la traza')
  }
}
