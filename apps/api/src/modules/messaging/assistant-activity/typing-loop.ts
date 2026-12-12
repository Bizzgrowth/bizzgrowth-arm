/*
 * Bucle del «escribiendo…» que ve el cliente mientras el Empleado IA trabaja.
 *
 * WhatsApp apaga solo el indicador (Meta a los 25 s; en WhatsApp por QR, Evolution lo apaga al
 * terminar el `delay` de `/chat/sendPresence`), así que se RENUEVA cada `renewMs` hasta que el
 * turno termina. El bucle es secuencial: Evolution responde cuando acaba el `composing` (y
 * entonces manda `paused`), así que el siguiente sale enseguida; Meta y Messenger responden al
 * instante y el bucle duerme hasta la siguiente renovación.
 *
 * - `kick()`: hay más mensajes por enviar (la lista y luego la foto). Si el bucle duerme, renueva
 *   ya; si hay un `composing` de Evolution en curso (la llegada del mensaje lo borró en el
 *   celular), lanza otro que termina 0,5 s ANTES que el actual: así su `paused` no pisa al
 *   siguiente.
 * - `stop()`: apaga el indicador (`paused`) una sola vez. Nunca lanza.
 * - `heartbeat()`: antes de cada renovación (no de la primera); false = detener (el Empleado IA
 *   se pausó o lo tomó una persona).
 * Tope `maxMs` por si un turno nunca termina. Todo es cosmético: los errores se ignoran.
 */

export interface TypingLoopOptions {
  /** Un `composing` de `durationMs` (puede tardar ese tiempo en resolver). Sin él, solo latido. */
  composing?: (durationMs: number) => Promise<void>
  /** Apaga el indicador. */
  paused?: () => Promise<void>
  heartbeat?: () => Promise<boolean> | boolean
  renewMs?: number
  maxMs?: number
  now?: () => number
}

export interface TypingLoop {
  kick(): void
  stop(): Promise<void>
  /** Termina cuando el bucle sale (pruebas). */
  readonly done: Promise<void>
}

export const TYPING_RENEW_MS = 12_000
export const TYPING_MAX_MS = 5 * 60_000
/** Margen para que el `composing` paralelo de `kick` termine antes que el que está en curso. */
const KICK_MARGIN_MS = 500
const KICK_MIN_MS = 1_000

async function quiet(fn: (() => Promise<unknown>) | undefined): Promise<void> {
  try {
    await fn?.()
  } catch {
    // cosmético
  }
}

export function startTypingLoop(o: TypingLoopOptions): TypingLoop {
  const renew = o.renewMs ?? TYPING_RENEW_MS
  const max = o.maxMs ?? TYPING_MAX_MS
  const now = o.now ?? Date.now
  const startedAt = now()
  let active = true
  let stopped = false
  let wake: (() => void) | null = null
  let inFlightUntil = 0

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => done(), ms)
      const done = () => {
        clearTimeout(timer)
        wake = null
        resolve()
      }
      wake = done
    })

  const send = o.composing
  const composing = (ms: number) => quiet(send ? () => send(ms) : undefined)

  const alive = async () => {
    if (!o.heartbeat) return true
    try {
      return await o.heartbeat()
    } catch {
      return true
    }
  }

  const run = async () => {
    let first = true
    while (active && now() - startedAt < max) {
      if (!first && !(await alive())) break
      first = false
      if (!active) break
      const t0 = now()
      inFlightUntil = t0 + renew
      await composing(renew)
      inFlightUntil = 0
      const left = renew - (now() - t0)
      if (active && left > 0) await sleep(left)
    }
    active = false
  }
  const done = run()

  return {
    kick() {
      if (!active) return
      if (wake) {
        wake()
        return
      }
      const left = inFlightUntil - now() - KICK_MARGIN_MS
      if (inFlightUntil && left >= KICK_MIN_MS) void composing(left)
    },
    async stop() {
      active = false
      wake?.()
      if (stopped) return
      stopped = true
      await quiet(o.paused)
    },
    done,
  }
}
