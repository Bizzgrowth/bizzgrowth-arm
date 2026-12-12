import { ContextMenu as ContextMenuPrimitive } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

// Mismas clases que `components/ui/dropdown-menu.tsx` (mismo aspecto, sin CSS nuevo).
const contentClasses =
  'anim-pop z-50 min-w-44 overflow-hidden rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg'
const itemClasses = cn(
  'relative flex cursor-default select-none items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none',
  'transition-colors duration-150 focus:bg-accent focus:text-accent-foreground',
  'data-disabled:pointer-events-none data-disabled:opacity-50',
  "[&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground focus:[&_svg]:text-accent-foreground",
)

/**
 * Menú contextual de los mensajes de la Bandeja (vive en `features/inbox` para no chocar
 * con el primitivo genérico de al integrar se pueden unificar). Menú contextual propio (clic derecho en escritorio, pulsación larga en táctil), con el mismo
 * aspecto que `DropdownMenu`. Radix lo abre en el punto del puntero, mueve el foco al menú y lo
 * cierra con Escape o clic fuera. No modal: el resto de la página no salta.
 */
export function ContextMenu({
  modal = false,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return <ContextMenuPrimitive.Root modal={modal} {...props} />
}
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger

export function ContextMenuContent({
  className,
  style,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Content>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        data-slot="context-menu-content"
        className={cn(contentClasses, 'overflow-y-auto', className)}
        // Alto disponible sin una clase nueva (el CSS del panel tiene presupuesto).
        style={{ maxHeight: 'var(--radix-context-menu-content-available-height)', ...style }}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  )
}

export function ContextMenuItem({
  className,
  variant = 'default',
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Item> & { variant?: 'default' | 'destructive' }) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      className={cn(
        itemClasses,
        variant === 'destructive' &&
          'text-destructive focus:bg-destructive/10 focus:text-destructive [&_svg]:text-destructive!',
        className,
      )}
      {...props}
    />
  )
}

export function ContextMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator
      className={cn('-mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  )
}
