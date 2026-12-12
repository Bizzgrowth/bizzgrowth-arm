import { type Permission, roleHasPermission, type UserRole } from '@inmobiliaria/contracts'

/*
 * Permisos de la UI = matriz ÚNICA de `@inmobiliaria/contracts` (permissions.ts), la misma que
 * aplica la API (autorización central) y la base (RLS). Sin copias locales: lo que la API
 * responde 404/403 no se muestra aquí. La API vuelve a validar todo.
 */
export type { Permission } from '@inmobiliaria/contracts'
export { PERMISSIONS } from '@inmobiliaria/contracts'

export function can(role: UserRole | null | undefined, permission: Permission): boolean {
  if (!role) return false
  return roleHasPermission(role, permission)
}

/** Re-exportado desde la fuente única de etiquetas. */
export { ROLE_LABELS } from '@/lib/labels'
