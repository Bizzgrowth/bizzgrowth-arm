import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** Bloque de carga con brillo. Dale el mismo tamaño que el contenido final (evita CLS). */
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('skeleton-surface rounded-md', className)}
      {...props}
    />
  )
}

/** Varias líneas de texto simuladas. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('grid gap-2', className)} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton
          // biome-ignore lint/suspicious/noArrayIndexKey: lista estática de placeholders
          key={i}
          className={cn('h-3.5', i === lines - 1 ? 'w-3/5' : 'w-full')}
        />
      ))}
    </div>
  )
}
