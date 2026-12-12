import { MoreHorizontal } from 'lucide-react'
import { ActionDropdownMenu } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { type PropertyActionTarget, usePropertyActions } from '../use-property-actions'

/**
 * Botón «Más» de la ficha de una propiedad. Las entradas salen de `usePropertyActions` (la
 * misma fuente que el «⋯» y el clic derecho del listado); sin entradas no pinta nada.
 */
export function PropertyActions({
  property,
  afterDelete,
}: {
  property: PropertyActionTarget
  afterDelete?: () => void
}) {
  const { entries, dialog } = usePropertyActions(property, { surface: 'detail', afterDelete })
  return (
    <>
      <ActionDropdownMenu
        entries={entries}
        trigger={
          <Button variant="outline" aria-label="Más acciones">
            <MoreHorizontal />
            <span className="hidden sm:inline">Más</span>
          </Button>
        }
      />
      {dialog}
    </>
  )
}
