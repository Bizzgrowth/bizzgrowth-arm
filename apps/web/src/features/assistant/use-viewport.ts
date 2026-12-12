import { useEffect, useState, useSyncExternalStore } from 'react'

/** Móvil = por debajo de `sm` (40rem = 640 px): el chat ocupa toda la pantalla. */
const COMPACT_QUERY = '(max-width: 39.999rem)'

function subscribe(cb: () => void) {
  const mql = window.matchMedia?.(COMPACT_QUERY)
  mql?.addEventListener('change', cb)
  return () => mql?.removeEventListener('change', cb)
}

export function useIsCompact(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(COMPACT_QUERY).matches ?? false,
    () => false,
  )
}

/**
 * Alto y desplazamiento del viewport VISIBLE (sin el teclado virtual). `100dvh` no descuenta el
 * teclado en iOS/Android: con esto la hoja a pantalla completa deja el campo de texto a la vista
 * mientras se escribe. Sin `visualViewport` devuelve `null` (el CSS usa `100dvh`).
 */
export function useVisualViewport(active: boolean): { height: number; top: number } | null {
  const [box, setBox] = useState<{ height: number; top: number } | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!active || !vv) {
      setBox(null)
      return
    }
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() =>
        setBox({ height: Math.round(vv.height), top: Math.round(vv.offsetTop) }),
      )
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      cancelAnimationFrame(frame)
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [active])
  return box
}
