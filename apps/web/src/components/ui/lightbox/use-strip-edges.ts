import { type CSSProperties, type RefObject, useEffect, useState } from 'react'

const FADE = 32

export interface StripView {
  /** Hay miniaturas escondidas a la izquierda / a la derecha. */
  start: boolean
  end: boolean
  /** Fracción visible del total (0–1] y posición del inicio visible (0–1): para la barra propia. */
  size: number
  offset: number
}

const EMPTY: StripView = { start: false, end: false, size: 1, offset: 0 }

/**
 * Qué parte de la tira de miniaturas se ve (pedido del dueño: «hacer saber que hay más
 * fotos»). Alimenta el desvanecido de los bordes y la barra delgada propia (la nativa se esconde
 * sola en Mac y en celulares, así que no sirve de señal).
 */
export function useStripEdges(ref: RefObject<HTMLElement | null>, deps: unknown[] = []) {
  const [view, setView] = useState<StripView>(EMPTY)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const max = el.scrollWidth - el.clientWidth
      const next: StripView =
        max <= 2
          ? EMPTY
          : {
              start: el.scrollLeft > 2,
              end: max - el.scrollLeft > 2,
              size: el.clientWidth / el.scrollWidth,
              offset: el.scrollLeft / el.scrollWidth,
            }
      setView((prev) =>
        prev.start === next.start &&
        prev.end === next.end &&
        Math.abs(prev.size - next.size) < 0.002 &&
        Math.abs(prev.offset - next.offset) < 0.002
          ? prev
          : next,
      )
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      ro?.disconnect()
    }
  }, [ref, ...deps])
  return view
}

/** Máscara que desvanece solo los bordes que esconden miniaturas. */
export function edgeMask({ start, end }: { start: boolean; end: boolean }): CSSProperties {
  if (!start && !end) return {}
  const from = start ? `transparent 0, black ${FADE}px` : 'black 0'
  const to = end ? `black calc(100% - ${FADE}px), transparent 100%` : 'black 100%'
  const mask = `linear-gradient(to right, ${from}, ${to})`
  return { maskImage: mask, WebkitMaskImage: mask }
}
