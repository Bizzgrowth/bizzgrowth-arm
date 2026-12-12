import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Card({
  className,
  interactive = false,
  ...props
}: ComponentProps<'div'> & { interactive?: boolean }) {
  return (
    <div
      data-slot="card"
      className={cn(
        'flex flex-col gap-5 rounded-2xl border bg-card py-5 text-card-foreground shadow-sm',
        interactive &&
          'transition-[translate,box-shadow,border-color,scale] duration-300 ease-(--ease-out-expo) hover:-translate-y-1 hover:border-primary/25 hover:shadow-lg active:scale-[0.995] active:duration-100 motion-reduce:hover:translate-y-0',
        className,
      )}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        'grid auto-rows-min grid-rows-[auto_auto] items-start gap-1.5 px-5 has-data-[slot=card-action]:grid-cols-[1fr_auto]',
        className,
      )}
      {...props}
    />
  )
}

/** Niveles de título que puede tomar una tarjeta (el h1 es siempre el de la página). */
export type CardHeadingLevel = 'h2' | 'h3' | 'h4'

/**
 * Título de la tarjeta. Por defecto `h2`: una tarjeta suelta en una página cuelga del `h1`
 * (detalles, formularios, monitor). Dentro de una sección que ya tiene `h2` (pestañas de
 * Configuración) se pasa `as="h3"` para no saltar ni repetir niveles (axe `heading-order`).
 */
export function CardTitle({
  as: Tag = 'h2',
  className,
  ...props
}: ComponentProps<'h2'> & { as?: CardHeadingLevel }) {
  return (
    <Tag
      data-slot="card-title"
      className={cn('font-display font-semibold text-base leading-tight', className)}
      {...props}
    />
  )
}

export function CardDescription({ className, ...props }: ComponentProps<'p'>) {
  return (
    <p
      data-slot="card-description"
      className={cn('text-muted-foreground text-sm', className)}
      {...props}
    />
  )
}

export function CardAction({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-action"
      className={cn('col-start-2 row-span-2 row-start-1 self-start justify-self-end', className)}
      {...props}
    />
  )
}

export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card-content" className={cn('px-5', className)} {...props} />
}

export function CardFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-footer"
      className={cn('flex items-center gap-2 px-5 [.border-t]:pt-5', className)}
      {...props}
    />
  )
}
