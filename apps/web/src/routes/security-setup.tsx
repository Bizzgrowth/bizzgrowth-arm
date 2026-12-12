import { ROBOTS_NOINDEX } from '@inmobiliaria/contracts/seo'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { LogOut, ShieldAlert, ShieldCheck } from 'lucide-react'
import { BrandLogo } from '@/components/brand'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TwoFactorSetup } from '@/features/auth/components/two-factor-setup'
import { securityOverviewQuery } from '@/features/auth/security-queries'
import { getSession, sessionQueryOptions, useSession } from '@/features/auth/session'
import { useLogout } from '@/features/auth/use-logout'

/**
 * `/security-setup`: la política exige verificación en dos pasos a este usuario (la de su
 * inmobiliaria, `settings.mfa_required_for`, o el mínimo de la plataforma
 * AUTH_REQUIRE_MFA_FOR_ADMINS) y aún no la tiene. El panel (`/v1/*`) queda bloqueado por la
 * API hasta activarla; aquí solo se puede configurar o cerrar sesión.
 */
export const Route = createFileRoute('/security-setup')({
  beforeLoad: async ({ context }) => {
    const session = await getSession(context.queryClient)
    if (!session) throw redirect({ to: '/login', replace: true })
    if (!session.session.mfaSetupRequired) throw redirect({ to: '/dashboard', replace: true })
  },
  head: () => ({
    meta: [
      { title: 'Activa la verificación en dos pasos · Bizzgrowth ARM' },
      { name: 'robots', content: ROBOTS_NOINDEX },
    ],
  }),
  component: SecuritySetupPage,
})

function SecuritySetupPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const overview = useQuery(securityOverviewQuery)
  const session = useSession()
  const logout = useLogout()
  return (
    <TooltipProvider>
      <main className="mx-auto grid min-h-dvh max-w-2xl content-start gap-6 px-5 py-10">
        <BrandLogo size="sm" />
        <div className="grid gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="size-6 text-warning" aria-hidden="true" />
            <h1 className="font-display font-semibold text-2xl">
              Activa la verificación en dos pasos
            </h1>
          </div>
          <p className="text-muted-foreground">
            {session?.user.platformAdmin
              ? 'Tu cuenta administra la plataforma: el segundo factor es obligatorio para proteger los datos de todas las inmobiliarias. Actívalo para continuar.'
              : `${session?.tenant.name ?? 'Tu inmobiliaria'} exige un segundo factor a tu rol para proteger sus datos. Actívalo para continuar al panel.`}
          </p>
        </div>
        <div className="rounded-2xl border bg-card p-5 shadow-sm">
          {overview.data ? (
            <TwoFactorSetup
              enabled={overview.data.twoFactorEnabled}
              required
              // Al activarla se refresca la sesión; primero se muestran los códigos de
              // recuperación y el botón "Ir al panel" queda habilitado.
              onChanged={() => {
                void queryClient.fetchQuery({ ...sessionQueryOptions, staleTime: 0 })
              }}
            />
          ) : (
            <Skeleton className="h-20 w-full" />
          )}
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" onClick={() => logout.mutate()} loading={logout.isPending}>
            <LogOut />
            Cerrar sesión
          </Button>
          <div className="flex flex-wrap gap-2">
            {/* Superadministrador: al activarla, también puede ir directo a la consola. */}
            {session?.user.platformAdmin && (
              <Button
                variant="outline"
                disabled={!overview.data?.twoFactorEnabled}
                onClick={() => navigate({ to: '/plataforma/solicitudes', replace: true })}
              >
                <ShieldCheck />
                Ir a la consola de plataforma
              </Button>
            )}
            <Button
              disabled={!overview.data?.twoFactorEnabled}
              onClick={() => navigate({ to: '/dashboard', replace: true })}
            >
              Ir al panel
            </Button>
          </div>
        </div>
      </main>
    </TooltipProvider>
  )
}
