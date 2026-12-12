import { MoreHorizontal } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/**
 * Botón «⋯» de una tarjeta o fila del listado. Aparece al pasar el ratón por el `group`
 * (tarjeta/fila), con el foco del teclado o con el menú abierto; en táctil (`pointer: coarse`)
 * siempre está. `overlay` = sobre la foto, con fondo translúcido oscuro como las demás marcas.
 * Recibe ref y props del `DropdownMenuTrigger` (`asChild`).
 */
export function PropertyMenuButton({
  propertyTitle,
  overlay = false,
  className,
  ...props
}: ComponentProps<'button'> & { propertyTitle: string; overlay?: boolean }) {
  return (
    <button
      type="button"
      aria-label={`Acciones de ${propertyTitle}`}
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-full outline-none transition-opacity duration-200',
        'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100',
        overlay
          ? '-my-1 -mr-1 pointer-events-auto relative z-10 border border-white/20 bg-black/55 text-white shadow-sm backdrop-blur-sm hover:bg-black/65 focus-visible:ring-2 focus-visible:ring-white/70'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
        className,
      )}
      {...props}
    >
      <MoreHorizontal className="size-4" aria-hidden="true" />
    </button>
  )
}
