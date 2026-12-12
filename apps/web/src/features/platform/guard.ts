import type { QueryClient } from '@tanstack/react-query'
import { notFound, redirect, rootRouteId } from '@tanstack/react-router'
import { requireLegalAcceptance } from '@/features/auth/guards'
import { getSession, sessionQueryOptions } from '@/features/auth/session'
import { isApiError } from '@/lib/api-client'

/**
 * `beforeLoad` de `/plataforma`: sin sesión → /login; 2FA pendiente → /security-setup; quien
 * no es superadministrador (o la API responde 404) → LA MISMA página 404 de una ruta
 * inexistente, sin pistas de que la consola existe. La API vuelve a comprobarlo en cada
 * petición (la marca `platformAdmin` de la sesión es solo una pista para no preguntar en vano).
 */
export async function requirePlatformAdmin({
  context,
  location,
}: {
  context: { queryClient: QueryClient }
  location: { href: string }
}) {
  const session = await getSession(context.queryClient)
  if (!session) {
    throw redirect({ to: '/login', search: { redirect: location.href }, replace: true })
  }
  if (!session.user.platformAdmin) throw notFound({ routeId: rootRouteId })
  if (session.session.mfaSetupRequired) throw redirect({ to: '/security-setup', replace: true })
  // Los superadministradores también aceptan los términos de su cuenta antes de entrar.
  requireLegalAcceptance(session, location)
  try {
    // Import diferido: los esquemas Zod de la consola no entran al bundle inicial.
    const { platformMeQuery } = await import('./api')
    const me = await context.queryClient.ensureQueryData(platformMeQuery)
    return { platformMe: me }
  } catch (e) {
    if (isApiError(e) && e.code === 'MFA_SETUP_REQUIRED') {
      // La sesión en caché puede ser anterior a desactivar la 2FA: se refresca para que
      // /security-setup no la dé por configurada y devuelva al panel sin explicación.
      await context.queryClient
        .fetchQuery({ ...sessionQueryOptions, staleTime: 0 })
        .catch(() => undefined)
      throw redirect({ to: '/security-setup', replace: true })
    }
    throw notFound({ routeId: rootRouteId })
  }
}
