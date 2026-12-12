import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { ArrowLeft, House, LayoutDashboard } from 'lucide-react'
import { m } from 'motion/react'
import { BrandIllustration, BrandLogo } from '@/components/brand'
import { Button } from '@/components/ui/button'
import { useSession } from '@/features/auth/session'
import { staggerContainer, staggerItem } from '@/motion/presets'

/**
 * 404 (app y páginas públicas): ilustración de marca animada, la ruta pedida y acciones útiles
 * según haya sesión (volver al panel) o no (ir al inicio del portal).
 */
export function NotFound() {
  const router = useRouter()
  const session = useSession()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const canGoBack = typeof window !== 'undefined' && window.history.length > 1

  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden bg-background">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_45%_at_50%_0%,color-mix(in_oklch,var(--primary)_13%,transparent),transparent)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,color-mix(in_oklch,var(--foreground)_5%,transparent)_1px,transparent_1px),linear-gradient(to_bottom,color-mix(in_oklch,var(--foreground)_5%,transparent)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]"
      />
      <header className="relative z-10 flex items-center justify-between p-5 sm:p-7">
        <Link to={session ? '/dashboard' : '/'} aria-label="Bizzgrowth ARM" className="rounded-lg">
          <BrandLogo size="sm" />
        </Link>
      </header>
      <div className="relative z-10 flex flex-1 items-center justify-center px-6 pb-16">
        <m.div
          variants={staggerContainer(0.08, 0.15)}
          initial="hidden"
          animate="visible"
          className="grid max-w-lg justify-items-center gap-5 text-center"
        >
          <div className="relative grid place-items-center">
            <span
              aria-hidden="true"
              className="absolute -top-6 select-none bg-gradient-to-b from-foreground/[0.07] to-transparent bg-clip-text font-bold font-display text-[9rem] text-transparent leading-none tracking-[-0.06em] sm:text-[11rem]"
            >
              404
            </span>
            <BrandIllustration variant="not-found" />
          </div>
          <m.p
            variants={staggerItem}
            className="font-semibold text-primary text-sm uppercase tracking-[0.14em]"
          >
            Error 404
          </m.p>
          <m.h1 variants={staggerItem} className="font-bold text-3xl tracking-tight sm:text-4xl">
            Esta dirección no existe
          </m.h1>
          <m.p variants={staggerItem} className="text-muted-foreground">
            La página que buscas se mudó o nunca estuvo aquí. Revisa el enlace o sigue desde uno de
            estos accesos.
          </m.p>
          <m.code
            variants={staggerItem}
            className="max-w-full truncate rounded-lg border bg-muted/60 px-3 py-1 font-mono text-muted-foreground text-xs"
          >
            {pathname}
          </m.code>
          <m.div variants={staggerItem} className="mt-2 flex flex-wrap justify-center gap-3">
            {canGoBack && (
              <Button variant="outline" onClick={() => router.history.back()}>
                <ArrowLeft />
                Volver
              </Button>
            )}
            {session ? (
              <Button asChild>
                <Link to="/dashboard">
                  <LayoutDashboard />
                  Ir al dashboard
                </Link>
              </Button>
            ) : (
              <>
                {/* Visitante sin sesión: solo el portal (el acceso del equipo no se anuncia al público). */}
                <Button asChild>
                  <Link to="/">
                    <House />
                    Ir al inicio
                  </Link>
                </Button>
              </>
            )}
          </m.div>
        </m.div>
      </div>
    </main>
  )
}
