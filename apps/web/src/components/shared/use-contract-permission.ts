import { type Permission, roleHasPermission } from '@inmobiliaria/contracts'
import { useCallback } from 'react'
import { useSession } from '@/features/auth/session'

/**
 * Permisos con la matriz COMPLETA de contracts (`ROLE_PERMISSIONS`), la misma que valida la API.
 * `features/auth/permissions.ts` tiene un subconjunto (sin documents, integrations, api_keys…);
 * este hook cubre las secciones de configuración, dashboard y monitor.
 */
export function useContractPermission() {
  const role = useSession()?.user.role ?? null
  return useCallback(
    (permission: Permission) => (role ? roleHasPermission(role, permission) : false),
    [role],
  )
}
