import { Ellipsis } from 'lucide-react'
import { ActionDropdownMenu, type ActionMenuEntry } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/*
 * Botón «⋯» visible de una tarjeta o fila de listado: abre las MISMAS entradas que el clic
 * derecho y la pulsación larga (`ActionContextMenu`). Va por encima del enlace que cubre la
 * tarjeta/fila (`relative z-10`), así que no abre el detalle al usarlo. Sin entradas no pinta nada.
 */
export function RowActionsMenu({
  entries,
  label,
  className,
}: {
  entries: readonly ActionMenuEntry[]
  /** Nombre accesible: «Acciones de <quién>». */
  label: string
  className?: string
}) {
  return (
    <ActionDropdownMenu
      entries={entries}
      trigger={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className={cn('relative z-10 shrink-0 text-muted-foreground', className)}
        >
          <Ellipsis />
        </Button>
      }
    />
  )
}
