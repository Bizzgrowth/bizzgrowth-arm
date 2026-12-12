import { useEffect } from 'react'

/**
 * Scroll suave con Lenis, solo en páginas públicas. Se carga de forma diferida (no entra en el
 * bundle del panel) y no se activa con `prefers-reduced-motion` ni en dispositivos táctiles. Su
 * CSS va con el módulo (como hoja estática bloqueaba el primer pintado de catálogo y ficha).
 */
export function useLenis() {
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const coarse = window.matchMedia?.('(pointer: coarse)').matches
    if (reduce || coarse) return

    let cancelled = false
    let destroy: (() => void) | undefined
    void Promise.all([import('lenis'), import('lenis/dist/lenis.css')]).then(
      ([{ default: Lenis }]) => {
        if (cancelled) return
        const lenis = new Lenis({ autoRaf: true, lerp: 0.11, anchors: true })
        destroy = () => lenis.destroy()
      },
    )
    return () => {
      cancelled = true
      destroy?.()
    }
  }, [])
}
