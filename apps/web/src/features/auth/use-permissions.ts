import { type Resource, roleCanSee } from '@inmobiliaria/contracts'
import { useCallback } from 'react'
import { can, type Permission } from './permissions'
import { useSession } from './session'

/**
 * Permisos del usuario actual. La API vuelve a validar todo: esto solo decide qué se muestra.
 *
 * ```tsx
 * const { can } = usePermissions()
 * {can('properties:write') && <Button>Nueva propiedad</Button>}
 * ```
 */
export function usePermissions() {
  const role = useSession()?.user.role ?? null
  const check = useCallback((permission: Permission) => can(role, permission), [role])
  const see = useCallback(
    (resource: Resource) => (role ? roleCanSee(role, resource) : false),
    [role],
  )
  return {
    role,
    can: check,
    /** ¿El rol ve el módulo? (si no, la API responde 404 y la UI no lo muestra). */
    canSee: see,
    isAdmin: role === 'admin',
    isAgent: role === 'agent',
    isReadOnly: role === 'read_only',
    /** Puede crear/editar datos de negocio (admin o agente). */
    canWrite: role === 'admin' || role === 'agent',
  }
}
