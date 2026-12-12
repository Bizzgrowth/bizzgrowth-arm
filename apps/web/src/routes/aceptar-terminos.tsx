import { ROBOTS_NOINDEX } from '@inmobiliaria/contracts/seo'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { LegalAcceptancePage } from '@/features/auth/components/legal-acceptance-page'
import { getSession } from '@/features/auth/session'
import { safeRedirect } from '@/lib/safe-redirect'

/**
 * `/aceptar-terminos`: pantalla NO evitable para quien no tiene la aceptación vigente de
 * los términos y la autorización de datos de su cuenta. Sin sesión → /login; 2FA obligatoria
 * pendiente → /security-setup (la API bloquea /v1 hasta activarla); ya aceptada → al destino.
 */
export const Route = createFileRoute('/aceptar-terminos')({
  validateSearch: (search: Record<string, unknown>): { redirect?: string } =>
    typeof search.redirect === 'string' ? { redirect: search.redirect } : {},
  beforeLoad: async ({ context, search }) => {
    const session = await getSession(context.queryClient)
    if (!session) throw redirect({ to: '/login', replace: true })
    if (session.session.mfaSetupRequired) throw redirect({ to: '/security-setup', replace: true })
    if (!session.session.legalAcceptanceRequired) {
      throw redirect({ href: safeRedirect(search.redirect) ?? '/dashboard', replace: true })
    }
  },
  head: () => ({
    meta: [
      { title: 'Acepta los términos de tu cuenta · Bizzgrowth ARM' },
      { name: 'robots', content: ROBOTS_NOINDEX },
    ],
  }),
  component: LegalAcceptanceRoute,
})

function LegalAcceptanceRoute() {
  const { redirect: redirectTo } = Route.useSearch()
  return <LegalAcceptancePage redirectTo={redirectTo} />
}
