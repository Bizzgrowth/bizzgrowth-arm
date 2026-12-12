import { Outlet, useRouter, useRouterState } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppointmentAlerts } from '@/features/appointments/appointment-alerts'
import { AssistantLauncher } from '@/features/assistant/assistant-launcher'
import { toggleAssistant } from '@/features/assistant/store'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { ChannelDownBanner } from '@/features/channels/whatsapp/channel-down-banner'
import { InboxAlerts } from '@/features/inbox/inbox-alerts'
import { SuspendedBanner } from '@/features/platform/suspended-banner'
import { ContactMissingBanner } from '@/features/settings/contact-missing-banner'
import { cn } from '@/lib/utils'
import { PageTransition } from '@/motion/page-transition'
import { AppSidebar } from './app-sidebar'
import { MobileNav } from './mobile-nav'
import { NAV_ITEMS, navItemVisible } from './nav-items'
import { isEditableTarget } from './shortcuts'
import { ShortcutsDialog, setShortcutsOpen } from './shortcuts-dialog'
import { Topbar } from './topbar'
import { useSidebarCollapsed } from './use-sidebar-state'

const CommandPalette = lazy(() => import('./command-palette'))

/** Id del contenedor que hace scroll en la app (el documento no se desplaza nunca). */
export const APP_SCROLL_ID = 'app-scroll'

/**
 * Layout autenticado: sidebar + (topbar + contenido) en un contenedor de altura de pantalla.
 *
 * El documento NO hace scroll: lo hace `#app-scroll`. Así los overlays de Radix (menús, selects,
 * diálogos, visor de fotos) que bloquean el scroll del body no hacen aparecer/desaparecer la barra
 * ni desplazan la página. La barra superior es `sticky` dentro del mismo contenedor (los
 * `sticky top-*` de las páginas siguen funcionando igual).
 */
export function AppLayout() {
  const router = useRouter()
  const session = useSession()
  const { can } = usePermissions()
  const { toggle: toggleSidebar } = useSidebarCollapsed()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteLoaded, setPaletteLoaded] = useState(false)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  // Asistente IA flotante: en todas las páginas del panel, solo con `dashboard:chat`.
  const canChat = can('dashboard:chat')
  // La bandeja usa todo el ancho y el alto (3 columnas con desplazamiento propio).
  const fullBleed = pathname === '/bandeja'

  // Si la sesión desaparece (expiró, 401), se re-ejecuta la guarda → /login?redirect=…
  useEffect(() => {
    if (session === null) void router.invalidate()
  }, [session, router])

  // Precarga en segundo plano el código de todos los módulos del menú (cuando el navegador está
  // ocioso): así el primer clic en cada módulo no espera a descargar su chunk.
  useEffect(() => {
    const preload = () => {
      // Solo los módulos que el rol puede ver: nada de un módulo ajeno llega al navegador.
      for (const item of NAV_ITEMS) {
        if (!navItemVisible(item, can)) continue
        void router.preloadRoute({ to: item.to }).catch(() => {})
      }
    }
    // Safari no tiene requestIdleCallback: se usa un temporizador corto.
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preload, { timeout: 2000 })
      return () => window.cancelIdleCallback(id)
    }
    const t = globalThis.setTimeout(preload, 800)
    return () => globalThis.clearTimeout(t)
  }, [router, can])

  // Cierra el drawer móvil al cambiar de ruta (también con atrás/adelante).
  // biome-ignore lint/correctness/useExhaustiveDependencies: depende solo del cambio de ruta
  useEffect(() => setMobileOpen(false), [pathname])

  // Atajos globales: ⌘/Ctrl+K paleta, ⌘/Ctrl+B sidebar, ⌘/Ctrl+J asistente IA, "?" atajos.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      if (mod && !e.altKey && key === 'k') {
        e.preventDefault()
        setPaletteLoaded(true)
        setPaletteOpen((o) => !o)
      } else if (mod && !e.altKey && !e.shiftKey && key === 'b') {
        if (e.target instanceof HTMLElement && e.target.isContentEditable) return
        e.preventDefault()
        toggleSidebar()
      } else if (mod && !e.altKey && !e.shiftKey && key === 'j' && canChat) {
        e.preventDefault()
        toggleAssistant()
      } else if (e.key === '?' && !mod && !isEditableTarget(e.target)) {
        e.preventDefault()
        setShortcutsOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleSidebar, canChat])

  const openPalette = () => {
    setPaletteLoaded(true)
    setPaletteOpen(true)
  }

  return (
    <TooltipProvider>
      <div data-app-shell className="flex h-dvh overflow-hidden bg-background">
        <a
          href="#contenido"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[70] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
        >
          Saltar al contenido
        </a>
        <AppSidebar />
        <MobileNav open={mobileOpen} onOpenChange={setMobileOpen} />
        <div
          id={APP_SCROLL_ID}
          data-scroll-restoration-id={APP_SCROLL_ID}
          className="relative flex min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-gutter:stable]"
        >
          <Topbar onOpenMobileNav={() => setMobileOpen(true)} onOpenCommand={openPalette} />
          <SuspendedBanner />
          <ContactMissingBanner />
          <ChannelDownBanner />
          <main id="contenido" className="flex-1 outline-none" tabIndex={-1}>
            <PageTransition
              className={cn(
                fullBleed ? 'w-full' : 'mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8',
                // Hueco al final para que lo último de la página suba por encima de la burbuja del
                // Asistente IA: su borde superior queda a 8,25 rem del fondo en móvil
                // (bottom 5 + 3,25) y a 9 rem desde `sm` (bottom 5,5 + 3,5); se suma ≈ 1 rem. Va
                // también en `lg` porque `lg:py-8` lo pisaría.
                canChat && !fullBleed && 'pb-36 sm:pb-40 lg:pb-40',
              )}
            >
              <Outlet />
            </PageTransition>
          </main>
        </div>
        <ShortcutsDialog />
        {/* Sonido y «(N)» de la pestaña en todo el panel (mantiene viva la conexión en vivo). */}
        <InboxAlerts />
        {/* Contador de citas nuevas del menú y aviso al agendarse una (misma conexión). */}
        <AppointmentAlerts />
        {canChat && <AssistantLauncher />}
        {paletteLoaded && (
          <Suspense fallback={null}>
            <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
          </Suspense>
        )}
      </div>
    </TooltipProvider>
  )
}
