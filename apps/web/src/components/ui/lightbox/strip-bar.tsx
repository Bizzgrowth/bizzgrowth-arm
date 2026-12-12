import type { PointerEvent, RefObject } from 'react'
import type { StripView } from './use-strip-edges'

/**
 * Barra delgada propia bajo las miniaturas: el tamaño dice cuánto se ve del total y se mueve con la
 * tira. Se puede tocar o arrastrar para avanzar (ratón, lápiz o dedo). Solo aparece si hay más
 * miniaturas de las que caben. Decorativa para lectores de pantalla (la tira ya es navegable).
 */
export function StripBar({
  stripRef,
  view,
}: {
  stripRef: RefObject<HTMLElement | null>
  view: StripView
}) {
  if (view.size >= 1) return null

  const seek = (e: PointerEvent<HTMLDivElement>) => {
    const el = stripRef.current
    if (!el) return
    const box = e.currentTarget.getBoundingClientRect()
    // El centro del indicador va a donde está el puntero.
    const ratio = (e.clientX - box.left) / box.width - view.size / 2
    el.scrollTo({ left: Math.max(0, ratio) * el.scrollWidth, behavior: 'auto' })
  }

  return (
    <div
      aria-hidden="true"
      data-testid="barra-miniaturas"
      className="group/bar mx-auto -mt-1 mb-2 w-[min(28rem,calc(100%-2rem))] cursor-pointer touch-none py-1.5 transition-opacity duration-200 group-data-closing/lightbox:opacity-0 sm:mb-3"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        seek(e)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e)
      }}
    >
      <div className="relative h-1 rounded-full bg-white/12 transition-[height] group-hover/bar:h-1.5">
        <div
          className="absolute inset-y-0 rounded-full bg-white/55 transition-colors group-hover/bar:bg-white/80"
          style={{ left: `${view.offset * 100}%`, width: `${Math.max(view.size * 100, 8)}%` }}
        />
      </div>
    </div>
  )
}
