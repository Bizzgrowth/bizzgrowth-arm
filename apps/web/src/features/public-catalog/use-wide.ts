import { useSyncExternalStore } from 'react'

/*
 * `true` desde `lg` (64rem). Lo que solo se ve en escritorio (collage del catálogo, tarjeta de
 * contacto de la ficha) no se pinta en móvil/tableta: en Lighthouse móvil ese render oculto
 * sumaba tiempo de bloqueo. En el build (sin `window`) vale `true`: el esqueleto trae el
 * hueco de escritorio y en móvil lo oculta el CSS (`hidden lg:block`).
 */
const WIDE_QUERY = '(min-width: 64rem)'

function subscribe(cb: () => void) {
  const mql = window.matchMedia?.(WIDE_QUERY)
  mql?.addEventListener('change', cb)
  return () => mql?.removeEventListener('change', cb)
}
const isWide = () => window.matchMedia?.(WIDE_QUERY).matches ?? true

export function useWide(): boolean {
  return useSyncExternalStore(subscribe, isWide, () => true)
}
