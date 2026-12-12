import { type RefObject, useEffect, useRef, useState } from 'react'

/**
 * `true` cuando el elemento está a `margin` de entrar en pantalla (y desde entonces siempre).
 * La ficha lo usa para no descargar ni evaluar el mapa (y su precarga de MapLibre) mientras el
 * usuario está arriba: en Lighthouse móvil ese trabajo caía dentro del tiempo de bloqueo.
 * Sin IntersectionObserver se considera visible de inmediato.
 */
export function useNearViewport<T extends Element>(
  margin = '800px',
): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near) return
    const el = ref.current
    if (!el || typeof IntersectionObserver !== 'function') {
      setNear(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true)
          io.disconnect()
        }
      },
      { rootMargin: `${margin} 0px` },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [near, margin])
  return [ref, near]
}
