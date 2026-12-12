import { LayoutGroup, m } from 'motion/react'
import { useId } from 'react'
import { cn } from '@/lib/utils'
import { spring } from '@/motion/presets'
import { AnimatedNumber } from './animated-number'

export interface StatusFilterOption<T extends string> {
  value: T
  label: string
  /** Conteo con los filtros actuales; `undefined` mientras carga. */
  count?: number
  /** Punto de color del estado (clase `bg-*`). */
  dot?: string
  /** Resalta el conteo (p. ej. escalaciones abiertas pendientes). */
  alert?: boolean
}

/**
 * Filtro por estado en forma de chips con conteo ("Todos 24 · Nuevo 5 · Calificado 3…").
 * Selección única, `radiogroup` navegable con flechas. Los chips se acomodan en varias
 * líneas cuando no caben: nunca hay scroll horizontal.
 */
export function StatusFilter<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T
  onChange: (value: T) => void
  options: readonly StatusFilterOption<T>[]
  label: string
  className?: string
}) {
  const id = useId()
  const move = (dir: 1 | -1) => {
    const i = options.findIndex((o) => o.value === value)
    const next = options[(i + dir + options.length) % options.length]
    if (next) {
      onChange(next.value)
      requestAnimationFrame(() =>
        document.getElementById(`${id}-${next.value}`)?.focus({ preventScroll: true }),
      )
    }
  }
  return (
    <LayoutGroup id={id}>
      <div
        role="radiogroup"
        aria-label={label}
        data-slot="status-filter"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault()
            move(1)
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault()
            move(-1)
          }
        }}
        className={cn('flex flex-wrap items-center gap-1.5', className)}
      >
        {options.map((o) => {
          const active = o.value === value
          return (
            // biome-ignore lint/a11y/useSemanticElements: chip con botón (patrón ARIA radio)
            <button
              key={o.value}
              id={`${id}-${o.value}`}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(o.value)}
              className={cn(
                'relative inline-flex h-8 items-center gap-1.5 rounded-full border px-3 font-medium text-[0.8125rem] outline-none',
                'transition-[color,border-color,background-color] duration-200',
                'focus-visible:ring-[3px] focus-visible:ring-ring/30',
                active
                  ? 'border-transparent text-primary-foreground'
                  : 'bg-card text-muted-foreground shadow-xs hover:border-ring/30 hover:text-foreground',
              )}
            >
              {active && (
                <m.span
                  layoutId="status-filter-indicator"
                  aria-hidden="true"
                  transition={spring.snappy}
                  className="absolute inset-0 rounded-full bg-primary shadow-sm"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {o.dot && (
                  <span
                    className={cn(
                      'size-2 rounded-full',
                      o.dot,
                      active && 'ring-2 ring-primary-foreground/70',
                    )}
                    aria-hidden="true"
                  />
                )}
                {o.label}
                <span
                  className={cn(
                    'min-w-6 rounded-full px-1.5 py-px text-center text-xs tabular-nums',
                    active
                      ? 'bg-primary-foreground/14 text-primary-foreground'
                      : o.alert
                        ? 'bg-destructive/12 text-destructive'
                        : 'bg-muted text-muted-foreground',
                  )}
                >
                  {o.count === undefined ? (
                    <span aria-hidden="true">·</span>
                  ) : (
                    <AnimatedNumber value={o.count} duration={600} />
                  )}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </LayoutGroup>
  )
}
