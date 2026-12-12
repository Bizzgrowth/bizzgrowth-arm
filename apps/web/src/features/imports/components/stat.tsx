import { cn } from '@/lib/utils'

const TONES = {
  default: 'text-foreground',
  success: 'text-success',
  warning: 'text-warning-foreground dark:text-warning',
  destructive: 'text-destructive',
} as const

/** Cifra resumida (vista previa y resultado). */
export function Stat({
  label,
  value,
  tone = 'default',
}: {
  label: string
  value: string
  tone?: keyof typeof TONES
}) {
  return (
    <div className="grid min-w-0 content-between gap-1 rounded-2xl border bg-card p-4 shadow-sm">
      <span className="text-pretty text-muted-foreground text-xs leading-snug sm:text-sm">
        {label}
      </span>
      <span className={cn('font-display font-semibold text-2xl tabular-nums', TONES[tone])}>
        {value}
      </span>
    </div>
  )
}
