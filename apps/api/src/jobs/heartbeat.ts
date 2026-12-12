/**
 * Latido de salud: ejecuta una comprobación real (base + cola pg-boss) cada `intervalMs` y
 * recuerda el resultado. `/health` (API y servicio `media`) responde con `status()` sin consultar
 * nada en la petición: el healthcheck de Docker es barato y una base colgada no deja peticiones
 * de salud colgadas.
 *
 * `status()` es `ok` solo si la ÚLTIMA comprobación terminó bien y es reciente (≤ `staleAfterMs`).
 * Si una comprobación se cuelga (sin respuesta de la base), no se lanza otra encima; al vencer
 * `timeoutMs` cuenta como fallo, y si el propio proceso deja de avanzar el latido envejece y el
 * estado pasa a `error` igualmente.
 */
export type ProbeStatus = 'ok' | 'error'

export interface HeartbeatOptions {
  /** Cada cuánto se comprueba (ms). */
  intervalMs: number
  /** Tiempo máximo de una comprobación (ms). */
  timeoutMs: number
  /** Antigüedad máxima del último éxito para seguir sano (por defecto 3 × intervalMs). */
  staleAfterMs?: number
  /** Aviso en el log al pasar de sano a fallo (una vez por racha). */
  onFailure?: (err: unknown) => void
  /** Aviso en el log al recuperarse. */
  onRecover?: () => void
  /** Reloj (pruebas). */
  now?: () => number
}

export interface Heartbeat {
  status(): ProbeStatus
  /** Último éxito (epoch ms) o null si aún no hubo ninguno. */
  lastOkAt(): number | null
  /** Ejecuta una comprobación ya (pruebas y arranque). */
  beat(): Promise<ProbeStatus>
  stop(): void
}

class ProbeTimeout extends Error {
  constructor(ms: number) {
    super(`la comprobación de salud no respondió en ${ms} ms`)
    this.name = 'ProbeTimeout'
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProbeTimeout(ms)), ms)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

export function startHeartbeat(probe: () => Promise<void>, opts: HeartbeatOptions): Heartbeat {
  const now = opts.now ?? Date.now
  const staleAfter = opts.staleAfterMs ?? opts.intervalMs * 3
  let lastOk: number | null = null
  let lastFailed = false
  let running: Promise<ProbeStatus> | null = null

  const beat = (): Promise<ProbeStatus> => {
    if (running) return running
    running = withTimeout(probe(), opts.timeoutMs)
      .then((): ProbeStatus => {
        if (lastFailed) opts.onRecover?.()
        lastOk = now()
        lastFailed = false
        return 'ok'
      })
      .catch((err: unknown): ProbeStatus => {
        if (!lastFailed) opts.onFailure?.(err)
        lastFailed = true
        return 'error'
      })
      .finally(() => {
        running = null
      })
    return running
  }

  const timer = setInterval(() => void beat(), opts.intervalMs)
  timer.unref()
  void beat()

  return {
    status: () => (!lastFailed && lastOk !== null && now() - lastOk <= staleAfter ? 'ok' : 'error'),
    lastOkAt: () => lastOk,
    beat,
    stop: () => clearInterval(timer),
  }
}
