/** La cola del proveedor está llena: se responde degradado en vez de esperar. */
export class ThrottleBusyError extends Error {
  constructor() {
    super('Proveedor de mapas ocupado')
    this.name = 'ThrottleBusyError'
  }
}

/**
 * Espaciado mínimo entre llamadas a un mismo proveedor (por proceso). Con 1000 ms se cumple
 * el "máximo 1 petición por segundo" de Nominatim. Si la espera superaría `maxWaitMs`, falla
 * de inmediato (`ThrottleBusyError`) para no colgar la interfaz.
 */
export class Throttle {
  private nextSlot = 0

  constructor(
    private readonly intervalMs: number,
    private readonly maxWaitMs: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const now = this.now()
    const start = Math.max(now, this.nextSlot)
    if (start - now > this.maxWaitMs) throw new ThrottleBusyError()
    this.nextSlot = start + this.intervalMs
    if (start > now) await this.sleep(start - now)
    return fn()
  }
}
