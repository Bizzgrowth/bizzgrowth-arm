import { cn } from '@/lib/utils'

/*
 * Clases compartidas por el menú desplegable (`dropdown-menu.tsx`) y el menú contextual
 * (`context-menu.tsx`): los dos se ven exactamente igual y no suman CSS al presupuesto.
 */

export const menuContentClasses =
  'anim-pop z-50 min-w-44 overflow-hidden rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg'

export const menuItemClasses = cn(
  'relative flex cursor-default select-none items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none',
  'transition-colors duration-150 focus:bg-accent focus:text-accent-foreground',
  'data-disabled:pointer-events-none data-disabled:opacity-50',
  "[&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground focus:[&_svg]:text-accent-foreground",
)

export const menuItemDestructiveClasses =
  'text-destructive focus:bg-destructive/10 focus:text-destructive [&_svg]:text-destructive!'

/** Hueco del indicador (✓ o punto) a la izquierda de los ítems de casilla y de opción. */
export const menuIndicatorClasses = 'absolute left-2.5 flex size-4 items-center justify-center'

export const menuLabelClasses = 'px-2.5 py-1.5 font-medium text-muted-foreground text-xs'

export const menuSeparatorClasses = '-mx-1 my-1 h-px bg-border'

export const menuShortcutClasses = 'ml-auto text-muted-foreground text-xs tracking-widest'
