import { ROBOTS_NOINDEX } from '@inmobiliaria/contracts/seo'
import { createFileRoute, Link, Outlet } from '@tanstack/react-router'
import { BrandLogo } from '@/components/brand'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthHero, AuthPhotoHeader } from '@/features/auth/components/auth-hero'
import { redirectIfAuthenticated } from '@/features/auth/guards'
import { ThemeToggle } from '@/features/shell/theme-toggle'
import { PageTransition } from '@/motion/page-transition'

// Validador sin Zod (las definiciones de ruta van en el bundle inicial).
const authSearchSchema = (search: Record<string, unknown>): { redirect?: string } =>
  typeof search.redirect === 'string' ? { redirect: search.redirect } : {}

export const Route = createFileRoute('/_auth')({
  validateSearch: authSearchSchema,
  beforeLoad: ({ context, search }) => redirectIfAuthenticated({ context, search }),
  // Pantallas de acceso: nunca indexables.
  head: () => ({ meta: [{ name: 'robots', content: ROBOTS_NOINDEX }] }),
  component: AuthLayout,
})

/**
 * Pantallas de acceso: formulario limpio a la izquierda y panel fotográfico (Medellín) a la
 * derecha en escritorio; en móvil la foto se reduce a una cabecera sobre el formulario.
 */
function AuthLayout() {
  return (
    <TooltipProvider>
      <div className="flex min-h-dvh bg-background">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <AuthPhotoHeader>
            <div className="flex items-center justify-between">
              <Link to="/" aria-label="Ir al portal de inmuebles" className="rounded-lg">
                <BrandLogo variant="white" size="sm" />
              </Link>
              <ThemeToggle className="text-white hover:bg-white/15 hover:text-white" />
            </div>
          </AuthPhotoHeader>

          <header className="hidden items-center justify-between px-8 pt-7 lg:flex xl:px-12">
            <Link to="/" aria-label="Ir al portal de inmuebles" className="rounded-lg">
              <BrandLogo size="sm" />
            </Link>
            <ThemeToggle />
          </header>

          <main className="-mt-3 flex flex-1 items-start justify-center px-5 pb-10 sm:px-8 lg:mt-0 lg:items-center lg:py-10">
            <div className="w-full max-w-[25rem] rounded-3xl bg-background pt-2 lg:pt-0">
              <PageTransition>
                <Outlet />
              </PageTransition>
            </div>
          </main>

          <footer className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 px-4 pb-5 text-muted-foreground text-xs lg:justify-start lg:px-12">
            <span>© {new Date().getFullYear()} Bizzgrowth ARM</span>
            <Link to="/terms" className="transition-colors hover:text-foreground">
              Términos
            </Link>
            <Link to="/privacy" className="transition-colors hover:text-foreground">
              Datos personales
            </Link>
            <Link to="/aviso-de-privacidad" className="transition-colors hover:text-foreground">
              Aviso de privacidad
            </Link>
          </footer>
        </div>
        <AuthHero />
      </div>
    </TooltipProvider>
  )
}
