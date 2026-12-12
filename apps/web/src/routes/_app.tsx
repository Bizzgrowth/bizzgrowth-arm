import { ROBOTS_NOINDEX } from '@inmobiliaria/contracts/seo'
import { createFileRoute } from '@tanstack/react-router'
import { requireSession } from '@/features/auth/guards'
import { AppLayout } from '@/features/shell/app-layout'

/** Layout autenticado (sin segmento de URL). Sin sesión → /login?redirect=… */
export const Route = createFileRoute('/_app')({
  beforeLoad: ({ context, location }) => requireSession({ context, location }),
  // Panel privado: nunca indexable (además de X-Robots-Tag y robots.txt).
  head: () => ({ meta: [{ name: 'robots', content: ROBOTS_NOINDEX }] }),
  component: AppLayout,
})
