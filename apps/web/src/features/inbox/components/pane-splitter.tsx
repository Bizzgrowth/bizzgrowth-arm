import { type KeyboardEvent, type PointerEvent, useRef } from 'react'
import { cn } from '@/lib/utils'

/*
 * Divisor redimensionable entre dos columnas ("splitter como WhatsApp Web"):
 *  - arrastrar con el mouse o el dedo (captura del puntero: no se pierde al salir de la línea);
 *  - teclado: ← → de a 16 px (Mayús: 64), Inicio/Fin = mínimo/máximo; Enter o doble clic
 *    restablece el ancho por defecto;
 *  - accesible: `role="separator"` con `aria-valuenow/min/max` y nombre.
 * `side` indica qué columna controla: `before` (la de la izquierda crece al arrastrar a la
 * derecha) o `after` (la de la derecha crece al arrastrar a la izquierda).
 */

export interface PaneLimits {
  min: number
  max: number
  initial: number
}

export function PaneSplitter({
  label,
  value,
  limits,
  side,
  onChange,
  onCommit,
}: {
  label: string
  value: number
  limits: PaneLimits
  side: 'before' | 'after'
  onChange: (width: number) => void
  /** Al soltar (o al terminar un cambio con teclado): se guarda la preferencia. */
  onCommit: (width: number) => void
}) {
  const drag = useRef<{ x: number; start: number; last: number } | null>(null)
  const clamp = (w: number) => Math.round(Math.min(limits.max, Math.max(limits.min, w)))
  const dir = side === 'before' ? 1 : -1

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, start: value, last: value }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const next = clamp(d.start + (e.clientX - d.x) * dir)
    if (next !== d.last) {
      d.last = next
      onChange(next)
    }
  }
  const end = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    onCommit(d.last)
  }
  const set = (w: number) => {
    const next = clamp(w)
    onChange(next)
    onCommit(next)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16
    if (e.key === 'ArrowRight') set(value + step * dir)
    else if (e.key === 'ArrowLeft') set(value - step * dir)
    else if (e.key === 'Home') set(limits.min)
    else if (e.key === 'End') set(limits.max)
    else if (e.key === 'Enter') set(limits.initial)
    else return
    e.preventDefault()
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: un <hr> no admite foco ni arrastre
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      tabIndex={0}
      title="Arrastra para ajustar · doble clic para restablecer"
      data-pane-splitter={side}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => set(limits.initial)}
      onKeyDown={onKeyDown}
      className={cn(
        'group relative z-10 -mx-1 w-2 shrink-0 cursor-col-resize touch-none select-none outline-none',
        'focus-visible:bg-ring/30',
      )}
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-colors duration-150 group-hover:w-0.5 group-hover:bg-primary/60 group-focus-visible:w-0.5 group-focus-visible:bg-primary"
      />
    </div>
  )
}
