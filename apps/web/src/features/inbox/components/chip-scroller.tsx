import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/*
 * Fila de cápsulas desplazable (pedido del usuario: "no se logran ver al final"):
 *  - la rueda vertical del mouse la mueve en horizontal (solo si hay hacia dónde: si no, la página
 *    sigue con su scroll);
 *  - barra de desplazamiento fina y visible cuando no caben (la temática de `index.css`);
 *  - degradado en el borde que tiene más cápsulas (máscara: sin colores fijos, claro y oscuro);
 *  - con Tab, la cápsula enfocada se trae a la vista.
 */

const FADE = 28

function maskFor(left: boolean, right: boolean): string | undefined {
  if (!left && !right) return undefined
  const a = left ? `transparent 0, black ${FADE}px` : 'black 0'
  const b = right ? `black calc(100% - ${FADE}px), transparent 100%` : 'black 100%'
  return `linear-gradient(to right, ${a}, ${b})`
}

export function ChipScroller({
  label,
  children,
  className,
  reveal,
}: {
  label: string
  children: ReactNode
  className?: string
  /** Cambia cuando cambian el filtro activo o las cápsulas: vuelve a traer la activa a la vista. */
  reveal?: string
}) {
  const ref = useRef<HTMLFieldSetElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    const left = el.scrollLeft > 1
    const right = max - el.scrollLeft > 1
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }))
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    measure()
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      const max = el.scrollWidth - el.clientWidth
      if (max <= 0) return
      const next = Math.min(max, Math.max(0, el.scrollLeft + e.deltaY))
      if (next === el.scrollLeft) return
      e.preventDefault()
      el.scrollLeft = next
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('scroll', measure)
      ro?.disconnect()
    }
  }, [measure])

  // Con un filtro del final («Spam», «Bloqueados») su cápsula queda a la vista; se repite si
  // cambian las cápsulas (p. ej. llega «Grupos» y la empuja).
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reveal` es la señal para volver a mirar
  useEffect(() => {
    const el = ref.current
    const pressed = el?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!el || !pressed) return
    const hidden = pressed.getBoundingClientRect().right - el.getBoundingClientRect().right
    if (hidden > 0) el.scrollLeft += hidden + FADE
  }, [reveal])

  const mask = maskFor(edges.left, edges.right)
  return (
    <fieldset
      ref={ref}
      aria-label={label}
      data-chip-scroller
      data-overflow-left={edges.left || undefined}
      data-overflow-right={edges.right || undefined}
      onFocus={(e) => {
        if (e.target !== e.currentTarget) {
          e.target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
        }
      }}
      className={cn('flex min-w-0 gap-1.5 overflow-x-auto overscroll-x-contain pb-1.5', className)}
      style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
    >
      {children}
    </fieldset>
  )
}
