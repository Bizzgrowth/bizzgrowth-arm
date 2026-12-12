import type { LucideIcon } from 'lucide-react'
import { LayoutGroup, m } from 'motion/react'
import { useId } from 'react'
import { cn } from '@/lib/utils'
import { spring } from '@/motion/presets'

export interface SegmentOption<T extends string> {
  value: T
  label: string
  icon?: LucideIcon
  /** Oculta el texto (queda como `aria-label`/`title`). */
  iconOnly?: boolean
}

/**
 * Conmutador segmentado (cuadrícula/tabla, kanban/tabla, mes/semana…) con indicador animado
 * por `layoutId`. Es un `radiogroup` navegable con flechas.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'default',
  className,
}: {
  value: T
  onChange: (value: T) => void
  options: readonly SegmentOption<T>[]
  label: string
  size?: 'sm' | 'default'
  className?: string
}) {
  const id = useId()
  const move = (dir: 1 | -1) => {
    const i = options.findIndex((o) => o.value === value)
    const next = options[(i + dir + options.length) % options.length]
    if (next) onChange(next.value)
  }
  return (
    <LayoutGroup id={id}>
      <div
        role="radiogroup"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault()
            move(1)
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault()
            move(-1)
          }
        }}
        className={cn(
          'inline-flex items-center gap-0.5 rounded-xl bg-muted p-1',
          size === 'sm' ? 'h-9' : 'h-10',
          className,
        )}
      >
        {options.map((o) => {
          const active = o.value === value
          const Icon = o.icon
          return (
            // biome-ignore lint/a11y/useSemanticElements: radio visual con botón (patrón ARIA)
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={o.iconOnly ? o.label : undefined}
              title={o.iconOnly ? o.label : undefined}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(o.value)}
              className={cn(
                'relative inline-flex h-full items-center justify-center gap-1.5 rounded-lg px-2.5 font-medium text-sm outline-none',
                'text-muted-foreground transition-colors duration-200 hover:text-foreground',
                'focus-visible:ring-[3px] focus-visible:ring-ring/30',
                active && 'text-foreground',
              )}
            >
              {active && (
                <m.span
                  layoutId="segment-indicator"
                  aria-hidden="true"
                  transition={spring.snappy}
                  className="absolute inset-0 rounded-lg bg-card shadow-sm dark:bg-accent"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {Icon && <Icon className="size-4" aria-hidden="true" />}
                {!o.iconOnly && o.label}
              </span>
            </button>
          )
        })}
      </div>
    </LayoutGroup>
  )
}
