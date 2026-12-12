import { useCallback, useEffect, useMemo, useReducer } from 'react'

/*
 * Estado del ciclo de fotos de una tarjeta. El índice 0 es la portada (siempre lista: la
 * pinta la tarjeta debajo); 1…n-1 son las fotos extra, que se montan de a UNA por delante (la
 * siguiente se precarga mientras se ve la actual) y no se muestran hasta estar decodificadas.
 *
 *   idle ──start──▶ intent (600 ms) ──▶ playing ──cada 1,8 s──▶ siguiente (si está lista)
 *     ▲                                    │
 *     └──────────────stop (fundido 300 ms)─┘          goTo (deslizar) ──▶ manual
 */

/** Tiempos (ms) ajustados a ojo con video. */
export const PHOTO_CYCLE_TIMING = {
  /** Espera al entrar (cruzar la rejilla con el ratón no dispara nada). */
  intent: 600,
  /**
   * Permanencia antes de precargar la 2.ª foto (dentro de la espera): cruzar la rejilla o hacer
   * scroll con el ratón encima no descarga ni decodifica nada (medido: menos cuadros perdidos).
   */
  preload: 150,
  /** Cada cuánto cambia de foto (desde el inicio de un fundido al del siguiente). */
  interval: 1800,
  /** Fundido cruzado entre fotos. */
  fade: 600,
  /** Fundido de vuelta a la portada al salir. */
  leave: 300,
} as const

export type PhotoCycleTiming = { [K in keyof typeof PHOTO_CYCLE_TIMING]: number }

export type PhotoCyclePhase = 'idle' | 'intent' | 'playing' | 'manual'

export interface PhotoCycleState {
  phase: PhotoCyclePhase
  /** Foto visible (0 = portada). */
  active: number
  /** Foto que queda debajo durante el fundido (null = ninguna). */
  previous: number | null
  /** Capas montadas (índices ≥ 1, en orden de montaje). */
  mounted: readonly number[]
  /** Capas decodificadas (la portada siempre). */
  ready: readonly number[]
  /** Capas que no cargaron: se saltan. */
  failed: readonly number[]
  /** Ya pasó el intervalo pero la siguiente aún no está decodificada. */
  waiting: boolean
  /** Saliendo: fundido rápido a la portada antes de desmontar las capas. */
  leaving: boolean
  /** Cambia en cada avance (reinicia la barra de progreso y el acercamiento lento). */
  step: number
}

type Action =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'tick' }
  | { type: 'ready'; index: number }
  | { type: 'failed'; index: number }
  | { type: 'goTo'; index: number }
  | { type: 'preload'; index: number }
  | { type: 'hold' }
  | { type: 'cleanup' }
  | { type: 'reset' }

const INITIAL: PhotoCycleState = {
  phase: 'idle',
  active: 0,
  previous: null,
  mounted: [],
  ready: [0],
  failed: [],
  waiting: false,
  leaving: false,
  step: 0,
}

/** Siguiente índice que no falló (vuelve a la portada al final). */
export function nextIndex(active: number, count: number, failed: readonly number[]): number {
  for (let k = 1; k < count; k++) {
    const i = (active + k) % count
    if (i === 0 || !failed.includes(i)) return i
  }
  return 0
}

const withMounted = (s: PhotoCycleState, i: number, count: number): readonly number[] =>
  i <= 0 || i >= count || s.mounted.includes(i) || s.failed.includes(i)
    ? s.mounted
    : [...s.mounted, i]

function advance(s: PhotoCycleState, count: number): PhotoCycleState {
  const target = nextIndex(s.active, count, s.failed)
  if (target === s.active) return { ...s, waiting: false }
  if (target !== 0 && !s.ready.includes(target)) {
    return { ...s, waiting: true, mounted: withMounted(s, target, count) }
  }
  const moved = { ...s, previous: s.active, active: target, waiting: false, step: s.step + 1 }
  return { ...moved, mounted: withMounted(moved, nextIndex(target, count, s.failed), count) }
}

export function photoCycleReducer(count: number) {
  return (s: PhotoCycleState, a: Action): PhotoCycleState => {
    switch (a.type) {
      case 'start':
        if (count < 2 || s.phase === 'intent' || s.phase === 'playing') return s
        // Reentrada: siempre desde la portada (la 2.ª foto es la primera en entrar).
        return {
          ...s,
          phase: 'intent',
          active: 0,
          previous: s.phase === 'manual' ? s.active : s.previous,
          leaving: false,
          waiting: false,
        }
      case 'stop':
        if (s.phase === 'idle') return s
        return { ...s, phase: 'idle', previous: s.active, active: 0, waiting: false, leaving: true }
      case 'tick':
        if (s.phase === 'intent') return advance({ ...s, phase: 'playing' }, count)
        if (s.phase === 'playing') return advance(s, count)
        return s
      case 'ready': {
        if (s.ready.includes(a.index)) return s
        const next = { ...s, ready: [...s.ready, a.index] }
        const waitingFor = nextIndex(s.active, count, s.failed)
        return s.waiting && s.phase === 'playing' && waitingFor === a.index
          ? advance(next, count)
          : next
      }
      case 'failed': {
        if (s.failed.includes(a.index)) return s
        const next = {
          ...s,
          failed: [...s.failed, a.index],
          mounted: s.mounted.filter((i) => i !== a.index),
        }
        // Si se esperaba esa foto, se salta a la siguiente.
        return s.waiting && s.phase === 'playing' ? advance(next, count) : next
      }
      case 'goTo': {
        if (a.index < 0 || a.index >= count || a.index === s.active) return s
        const moved: PhotoCycleState = {
          ...s,
          phase: 'manual',
          previous: s.active,
          active: a.index,
          waiting: false,
          leaving: false,
          step: s.step + 1,
        }
        const withTarget = { ...moved, mounted: withMounted(moved, a.index, count) }
        return { ...withTarget, mounted: withMounted(withTarget, a.index + 1, count) }
      }
      case 'hold':
        // El usuario toma la tarjeta (deslizar): se queda en la foto actual, sin temporizadores.
        return s.phase === 'manual' ? s : { ...s, phase: 'manual', waiting: false, leaving: false }
      case 'preload': {
        const mounted = withMounted(s, a.index, count)
        return mounted === s.mounted ? s : { ...s, mounted }
      }
      case 'cleanup':
        // Tras el fundido de salida: se desmontan las capas (la reentrada las vuelve a montar
        // desde la caché del navegador).
        return s.phase === 'idle' ? { ...INITIAL, failed: s.failed } : s
      case 'reset':
        return { ...INITIAL, failed: s.failed }
    }
  }
}

export interface PhotoCycle {
  state: PhotoCycleState
  /** Ratón/foco/reproducción automática: empieza tras la espera inicial. */
  start: () => void
  /** Vuelve a la portada con un fundido rápido. */
  stop: () => void
  /** Cambio manual (deslizar): sin temporizadores. */
  goTo: (index: number) => void
  /** Pasa a manual sin cambiar de foto (empieza un deslizamiento). */
  hold: () => void
  /** Sin animación (la tarjeta salió de pantalla). */
  reset: () => void
  /** Pide montar (precargar) una capa sin mostrarla. */
  preload: (index: number) => void
  markReady: (index: number) => void
  markFailed: (index: number) => void
}

/**
 * Ciclo de fotos de UNA tarjeta: el estado vive aquí (la rejilla no se vuelve a pintar).
 * `reducedMotion`: no pasan solas (sí `goTo`). `count` < 2: no hace nada.
 */
export function usePhotoCycle({
  count,
  reducedMotion = false,
  timing = PHOTO_CYCLE_TIMING,
}: {
  count: number
  reducedMotion?: boolean
  timing?: PhotoCycleTiming
}): PhotoCycle {
  const reducer = useMemo(() => photoCycleReducer(count), [count])
  const [state, dispatch] = useReducer(reducer, INITIAL)
  const { phase, waiting, leaving, step } = state

  // Un solo temporizador a la vez; se limpia al cambiar de paso (`step`) y al desmontar.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `step` reprograma el intervalo en cada avance
  useEffect(() => {
    let ms: number | null = null
    if (phase === 'intent') ms = timing.intent
    else if (phase === 'playing' && !waiting) ms = timing.interval
    if (ms === null) return
    const t = setTimeout(() => dispatch({ type: 'tick' }), ms)
    return () => clearTimeout(t)
  }, [phase, waiting, step, timing])

  // Precarga de la 2.ª foto tras una permanencia corta (si ya estaba montada, no hace nada).
  useEffect(() => {
    if (phase !== 'intent') return
    const t = setTimeout(
      () => dispatch({ type: 'preload', index: nextIndex(0, count, []) }),
      timing.preload,
    )
    return () => clearTimeout(t)
  }, [phase, count, timing])

  useEffect(() => {
    if (!leaving || phase !== 'idle') return
    const t = setTimeout(() => dispatch({ type: 'cleanup' }), timing.leave + 80)
    return () => clearTimeout(t)
  }, [leaving, phase, timing])

  const start = useCallback(() => {
    if (!reducedMotion) dispatch({ type: 'start' })
  }, [reducedMotion])
  const stop = useCallback(() => dispatch({ type: 'stop' }), [])
  const goTo = useCallback((index: number) => dispatch({ type: 'goTo', index }), [])
  const hold = useCallback(() => dispatch({ type: 'hold' }), [])
  const reset = useCallback(() => dispatch({ type: 'reset' }), [])
  const markReady = useCallback((index: number) => dispatch({ type: 'ready', index }), [])
  const markFailed = useCallback((index: number) => dispatch({ type: 'failed', index }), [])
  const preload = useCallback((index: number) => dispatch({ type: 'preload', index }), [])
  return { state, start, stop, goTo, hold, reset, preload, markReady, markFailed }
}
