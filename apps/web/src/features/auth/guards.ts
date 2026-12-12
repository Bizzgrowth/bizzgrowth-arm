import type { AuthSession } from '@inmobiliaria/contracts'
import type { QueryClient } from '@tanstack/react-query'
import { notFound, redirect, rootRouteId } from '@tanstack/react-router'
import { safeRedirect } from '@/lib/safe-redirect'
import { can, type Permission } from './permissions'
import { getSession } from './session'

interface GuardArgs {
  context: { queryClient: QueryClient }
  location: { href: string }
}

/** `beforeLoad` del layout autenticado: sin sesión → /login?redirect=<ruta actual>. */
export async function requireSession({ context, location }: GuardArgs) {
  const session = await getSession(context.queryClient)
  if (!session) {
    throw redirect({ to: '/login', search: { redirect: location.href }, replace: true })
  }
  // Política de 2FA obligatoria sin configurar: la API bloquea /v1 hasta activarla.
  if (session.session.mfaSetupRequired) {
    throw redirect({ to: '/security-setup', replace: true })
  }
  requireLegalAcceptance(session, location)
  return { session }
}

/**
 * Sin la aceptación vigente de términos y datos de su cuenta, el panel (y la consola de
 * plataforma) no se usa hasta aceptarla en `/aceptar-terminos`; luego vuelve al destino pedido.
 */
export function requireLegalAcceptance(session: AuthSession, location: { href: string }) {
  if (session.session.legalAcceptanceRequired) {
    throw redirect({
      to: '/aceptar-terminos',
      search: { redirect: location.href },
      replace: true,
    })
  }
}

/** `beforeLoad` de las pantallas de auth: con sesión → destino pedido o /dashboard. */
export async function redirectIfAuthenticated({
  context,
  search,
}: {
  context: { queryClient: QueryClient }
  search: { redirect?: string }
}) {
  const session = await getSession(context.queryClient)
  if (session) {
    throw redirect({ href: safeRedirect(search.redirect) ?? '/dashboard', replace: true })
  }
}

/**
 * `beforeLoad` de rutas restringidas por permiso (p. ej. Monitor solo admin). Paridad con la
 * API: una ruta no permitida muestra LA MISMA página 404 que una ruta inexistente (a nivel raíz,
 * sin el layout), sin pistas de que la pantalla existe.
 */
export function requirePermission(session: AuthSession, permission: Permission) {
  if (!can(session.user.role, permission)) {
    throw notFound({ routeId: rootRouteId })
  }
}

/**
 * Como `requirePermission`, para módulos cuyas secciones piden permisos distintos (Configuración, Conectores, Empleado IA): entra quien vea AL MENOS una sección; para el resto,
 * el mismo 404 que una ruta inexistente.
 */
export function requireAnyPermission(session: AuthSession, permissions: readonly Permission[]) {
  if (!permissions.some((p) => can(session.user.role, p))) {
    throw notFound({ routeId: rootRouteId })
  }
}
