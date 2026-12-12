import type { LucideIcon } from 'lucide-react'
import { m } from 'motion/react'
import { AnimatedNumber } from '@/components/shared/animated-number'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'

/** Nivel de uso: < 70 % normal, 70–89 % advertencia, ≥ 90 % crítico. */
export function usageLevel(used: number, limit: number | null): 'ok' | 'warning' | 'critical' {
  if (limit === null || limit === 0) return 'ok'
  const ratio = used / limit
  if (ratio >= 0.9) return 'critical'
  if (ratio >= 0.7) return 'warning'
  return 'ok'
}

const barTone = {
  ok: 'bg-primary',
  warning: 'bg-warning',
  critical: 'bg-destructive',
} as const

/**
 * Medidor de consumo frente al límite del plan. La barra se llena con `scaleX` (compositor,
 * sin animar `width`). `limit: null` = ilimitado.
 */
export function UsageMeter({
  label,
  icon: Icon,
  used,
  limit,
  unlimitedLabel = 'Ilimitadas',
}: {
  label: string
  icon: LucideIcon
  used: number
  limit: number | null
  unlimitedLabel?: string
}) {
  const level = usageLevel(used, limit)
  const ratio = limit ? Math.min(1, used / limit) : 0
  return (
    <div className="grid gap-3 rounded-2xl border bg-card p-5">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-medium text-sm">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          {label}
        </span>
        {level !== 'ok' && (
          <span
            className={cn(
              'rounded-full px-2 py-0.5 font-medium text-xs',
              level === 'critical'
                ? 'bg-destructive/10 text-destructive'
                : 'bg-warning/18 text-warning-foreground dark:text-warning',
            )}
          >
            {level === 'critical'
              ? used >= (limit ?? 0)
                ? 'Límite alcanzado'
                : 'Casi al límite'
              : 'Uso alto'}
          </span>
        )}
      </div>
      <p className="flex items-baseline gap-1.5">
        <AnimatedNumber
          value={used}
          className="font-bold font-display text-3xl tabular-nums tracking-tight"
        />
        <span className="text-muted-foreground text-sm">
          {limit === null ? `· ${unlimitedLabel}` : `de ${limit}`}
        </span>
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: <meter> nativo no permite la barra animada con scaleX */}
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit ?? used}
        aria-valuenow={used}
        aria-valuetext={
          limit === null ? `${used} (${unlimitedLabel.toLowerCase()})` : `${used} de ${limit}`
        }
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        {limit === null ? (
          <div className="h-full w-full bg-[repeating-linear-gradient(135deg,var(--color-primary)_0_6px,transparent_6px_12px)] opacity-25" />
        ) : (
          <m.div
            className={cn('h-full w-full origin-left rounded-full', barTone[level])}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: ratio }}
            transition={{ duration: 1.1, ease: ease.outExpo, delay: 0.15 }}
          />
        )}
      </div>
    </div>
  )
}
