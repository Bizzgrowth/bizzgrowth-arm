import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

/** Sección con título pequeño dentro de un panel lateral. */
export function SheetSection({
  title,
  children,
  className,
  aside,
}: {
  title: ReactNode
  children: ReactNode
  className?: string
  aside?: ReactNode
}) {
  return (
    <section className={cn('grid gap-3', className)}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="font-semibold text-muted-foreground text-xs uppercase tracking-wider">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** Fila "icono · etiqueta · valor" que nunca desborda (el valor hace salto de línea). */
export function DetailRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon
  label: string
  children: ReactNode
}) {
  return (
    <div className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5">
      <Icon className="mt-0.5 size-4 text-muted-foreground" aria-hidden="true" />
      <div className="grid min-w-0 gap-0.5">
        <span className="text-muted-foreground text-xs">{label}</span>
        <div className="min-w-0 break-words text-sm">{children}</div>
      </div>
    </div>
  )
}

/** Número con etiqueta (conteos de una inmobiliaria). */
export function Metric({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="grid min-w-0 gap-0.5 rounded-xl border bg-muted/30 px-3 py-2.5">
      <span className="font-bold font-display text-xl tabular-nums leading-tight">
        {new Intl.NumberFormat('es-CO').format(value)}
      </span>
      <span className="truncate text-muted-foreground text-xs">{label}</span>
      {hint && <span className="truncate text-[0.6875rem] text-muted-foreground">{hint}</span>}
    </div>
  )
}

export function SheetSkeleton() {
  return (
    <div className="grid gap-5 p-5" aria-busy="true">
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <div className="grid gap-3">
        {Array.from({ length: 5 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    </div>
  )
}
