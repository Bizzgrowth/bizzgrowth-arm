import type { ImportEntity } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { FileUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/features/auth/use-permissions'

/**
 * Botón "Importar" de las cabeceras de Propiedades, Propietarios y Leads. Paridad con la
 * API: solo lo ve quien puede importar (`imports:manage`) Y crear esa entidad.
 */
export function ImportButton({ entity }: { entity: ImportEntity }) {
  const { can } = usePermissions()
  if (!can('imports:manage') || !can(`${entity}:write`)) return null
  return (
    <Button asChild variant="outline">
      <Link to="/imports" search={{ entity }}>
        <FileUp aria-hidden="true" />
        Importar
      </Link>
    </Button>
  )
}
