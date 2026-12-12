import { useCallback, useEffect, useState } from 'react'

/** Miniaturas de la tira que se bajan a la vez. */
export const STRIP_CONCURRENCY = 3

/** Índices ordenados por cercanía a `index` (él mismo, luego +1, -1, +2, -2…). */
export function byDistance(index: number, count: number): number[] {
  const out: number[] = []
  if (index >= 0 && index < count) out.push(index)
  for (let d = 1; out.length < count && d < count; d++) {
    if (index + d < count) out.push(index + d)
    if (index - d >= 0) out.push(index - d)
  }
  return out
}

/**
 * Cola de carga de la tira del visor. En una red lenta, pedir las 36 miniaturas de golpe
 * le quita el ancho de banda a la foto que se está mirando. Aquí:
 * - no se admite ninguna mientras la foto actual no haya llegado (`active` = false);
 * - después se piden de a `STRIP_CONCURRENCY`, las más cercanas a la foto actual primero;
 * - las que ya se pidieron no se cancelan (son ≈10 KB y quedan en caché).
 * `loadable[i]` = false para las que no tienen imagen (no ocupan turno).
 */
export function useStripQueue(loadable: readonly boolean[], index: number, active: boolean) {
  const [requested, setRequested] = useState<ReadonlySet<number>>(() => new Set())
  const [settled, setSettled] = useState<ReadonlySet<number>>(() => new Set())
  const count = loadable.length

  useEffect(() => {
    if (!active) return
    let inFlight = 0
    for (const i of requested) if (!settled.has(i)) inFlight++
    const free = STRIP_CONCURRENCY - inFlight
    if (free <= 0) return
    const next = byDistance(index, count)
      .filter((i) => loadable[i] && !requested.has(i))
      .slice(0, free)
    if (next.length > 0) setRequested((r) => new Set([...r, ...next]))
  }, [active, index, count, loadable, requested, settled])

  /** La miniatura `i` terminó (cargada o con error): libera su turno. */
  const settle = useCallback(
    (i: number) => setSettled((s) => (s.has(i) ? s : new Set(s).add(i))),
    [],
  )
  return { requested, settle }
}
