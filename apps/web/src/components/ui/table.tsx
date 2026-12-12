import { type ComponentProps, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/** ¿El contenedor tiene desplazamiento horizontal? (se recalcula al cambiar de tamaño). */
function useHorizontalOverflow() {
  const ref = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 1)
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [])
  return { ref, overflow }
}

export function Table({ className, ...props }: ComponentProps<'table'>) {
  const { ref, overflow } = useHorizontalOverflow()
  return (
    // Si la tabla no cabe (móvil), el contenedor desplazable se puede enfocar y mover con el
    // teclado (WCAG 2.1.1); con su nombre para lectores de pantalla.
    <div
      ref={ref}
      data-slot="table-container"
      className="relative w-full overflow-x-auto outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
      {...(overflow
        ? {
            tabIndex: 0,
            role: 'region',
            'aria-label': props['aria-label'] ?? 'Tabla (desplázala para ver más columnas)',
          }
        : {})}
    >
      <table className={cn('w-full caption-bottom text-sm', className)} {...props} />
    </div>
  )
}

export function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return (
    <thead className={cn('[&_tr]:border-b [&_tr]:hover:bg-transparent', className)} {...props} />
  )
}

export function TableBody({ className, ...props }: ComponentProps<'tbody'>) {
  return <tbody className={cn('[&_tr:last-child]:border-0', className)} {...props} />
}

export function TableFooter({ className, ...props }: ComponentProps<'tfoot'>) {
  return (
    <tfoot
      className={cn('border-t bg-muted/50 font-medium [&>tr]:last:border-b-0', className)}
      {...props}
    />
  )
}

export function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr
      className={cn(
        'border-b transition-colors duration-150 hover:bg-primary/[0.035] dark:hover:bg-white/[0.035] data-[state=selected]:bg-accent',
        className,
      )}
      {...props}
    />
  )
}

export function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      className={cn(
        'h-10 whitespace-nowrap px-3 text-left align-middle font-medium text-muted-foreground text-xs uppercase tracking-wide',
        className,
      )}
      {...props}
    />
  )
}

export function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td className={cn('whitespace-nowrap px-3 py-3 align-middle', className)} {...props} />
}

export function TableCaption({ className, ...props }: ComponentProps<'caption'>) {
  return <caption className={cn('mt-4 text-muted-foreground text-sm', className)} {...props} />
}
