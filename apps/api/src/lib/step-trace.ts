import { AsyncLocalStorage } from 'node:async_hooks'

/*
 * RECOLECTOR DE PASOS de un turno (sin pasarlo por parámetro a cada función). El copiloto
 * abre un recolector al atender un pedido (`modules/copilot/trace.ts`); todo paso del monitor que
 * se registre dentro (`logStep`: entendió el pedido, propuesta, aplicado, errores, descartes,
 * transcripción) y las notas propias (consumo de la IA, consultas) quedan en la traza del turno.
 * Fuera de un recolector `noteStep` no hace nada. Solo metadatos: códigos, intenciones, acciones,
 * tiempos y consumo; nunca el texto del pedido ni datos de clientes.
 */

export interface StepNote {
  step: string
  status: string
  details: Record<string, unknown>
  /** Milisegundos desde que empezó el turno. */
  at: number
}

interface Collector {
  started: number
  notes: StepNote[]
}

const store = new AsyncLocalStorage<Collector>()
/** Tope de pasos por turno (un bucle no llena la base). */
const MAX_NOTES = 40

export function noteStep(step: string, status: string, details: Record<string, unknown> = {}) {
  const c = store.getStore()
  if (!c || c.notes.length >= MAX_NOTES) return
  c.notes.push({ step, status, details, at: Date.now() - c.started })
}

/**
 * Corre `fn` recolectando sus pasos y al terminar (bien o con error, que se relanza) entrega la
 * traza a `done` (sus fallas no afectan el turno).
 */
export async function collectSteps<T>(
  fn: () => Promise<T>,
  done: (notes: StepNote[], durationMs: number) => Promise<void>,
): Promise<T> {
  const c: Collector = { started: Date.now(), notes: [] }
  try {
    return await store.run(c, fn)
  } finally {
    await done(c.notes, Date.now() - c.started).catch(() => undefined)
  }
}
