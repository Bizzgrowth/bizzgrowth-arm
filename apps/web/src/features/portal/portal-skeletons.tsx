import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

/** Tarjeta en carga: mismas medidas que la final (foto 4:3 + precio, tipo, barrio, datos). */
export function PortalCardSkeleton({ className }: { className?: string }) {
  return (
    <li className={cn('grid gap-3', className)} aria-hidden="true">
      <Skeleton className="aspect-[4/3] w-full rounded-2xl" />
      <div className="grid gap-2 px-0.5">
        <Skeleton className="h-7 w-2/5" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-4 w-3/5" />
        <Skeleton className="mt-1.5 h-4 w-4/5" />
      </div>
    </li>
  )
}

/** Fila de la vista Lista en carga. */
export function PortalRowSkeleton() {
  return (
    <li
      className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-4 rounded-2xl border bg-card p-2.5 sm:grid-cols-[11rem_minmax(0,1fr)] lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-6 lg:p-3"
      aria-hidden="true"
    >
      <Skeleton className="aspect-square rounded-xl sm:aspect-[4/3]" />
      <div className="grid content-center gap-2.5">
        <Skeleton className="h-6 w-2/5" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </li>
  )
}
