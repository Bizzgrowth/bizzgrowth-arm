import type { LucideIcon } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { staggerItem } from '@/motion/presets'
import { Skeleton } from './skeleton'

type Tone = 'primary' | 'gold' | 'success' | 'warning' | 'destructive' | 'info'

const toneClasses: Record<Tone, string> = {
  primary: 'bg-primary/10 text-primary',
  gold: 'bg-gold/20 text-gold-foreground dark:text-gold',
  success: 'bg-success/12 text-success',
  warning: 'bg-warning/20 text-warning-foreground dark:text-warning',
  destructive: 'bg-destructive/10 text-destructive',
  info: 'bg-info/12 text-info',
}

/**
 * Tarjeta de KPI. Úsala dentro de un contenedor `staggerContainer` para que entren escalonadas.
 * Con `loading` reserva exactamente el mismo alto (sin saltos).
 */
export function StatCard({
  label,
  value,
  icon: Icon,
  tone = 'primary',
  hint,
  trend,
  loading = false,
  className,
}: {
  label: ReactNode
  value: ReactNode
  icon: LucideIcon
  tone?: Tone
  hint?: ReactNode
  /** Variación porcentual frente al periodo anterior. */
  trend?: number
  loading?: boolean
  className?: string
}) {
  return (
    <m.div
      variants={staggerItem}
      className={cn(
        'group relative overflow-hidden rounded-2xl border bg-card p-5 shadow-sm',
        'transition-[translate,box-shadow] duration-300 ease-(--ease-out-expo) hover:-translate-y-0.5 hover:shadow-md motion-reduce:hover:translate-y-0',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="font-medium text-muted-foreground text-sm">{label}</p>
        <span
          className={cn(
            'flex size-9 items-center justify-center rounded-xl transition-transform duration-300 ease-(--ease-spring) group-hover:scale-110 group-hover:-rotate-6',
            toneClasses[tone],
          )}
        >
          <Icon className="size-4.5" aria-hidden="true" />
        </span>
      </div>
      <div className="mt-3 flex h-9 items-end gap-2">
        {loading ? (
          <Skeleton className="h-8 w-20" />
        ) : (
          <span className="font-bold font-display text-3xl tabular-nums leading-none tracking-tight">
            {value}
          </span>
        )}
        {!loading && trend !== undefined && (
          <span
            className={cn(
              'mb-0.5 font-medium text-xs tabular-nums',
              trend >= 0 ? 'text-success' : 'text-destructive',
            )}
          >
            {trend >= 0 ? '+' : ''}
            {trend.toFixed(1)}%
          </span>
        )}
      </div>
      {hint && <p className="mt-2 text-muted-foreground text-xs">{hint}</p>}
    </m.div>
  )
}
