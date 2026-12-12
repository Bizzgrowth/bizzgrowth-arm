import { Menu, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { useAppointmentsNavBadge } from '@/features/appointments/use-appointments-nav-badge'
import { Breadcrumbs } from './breadcrumbs'
import { isMac, MOD_KEY } from './shortcuts'
import { counterPhrase, usePlatformConsole } from './use-platform-console'

/**
 * Barra superior: migas + búsqueda (⌘K). La cuenta, la apariencia y la configuración viven en el
 * sidebar (tarjeta de cuenta al pie), así la barra queda limpia.
 */
export function Topbar({
  onOpenMobileNav,
  onOpenCommand,
}: {
  onOpenMobileNav: () => void
  onOpenCommand: () => void
}) {
  const platform = usePlatformConsole()
  const appointments = useAppointmentsNavBadge()
  // Pendientes dentro del menú (consola del superadministrador: citas nuevas): aviso
  // sobre el botón del menú en móvil, donde el menú lateral está cerrado.
  const alerts = [
    platform.requests > 0 ? counterPhrase(platform.requests) : null,
    platform.moderation > 0 ? counterPhrase(platform.moderation, 'moderation') : null,
    appointments?.phrase ?? null,
  ].filter(Boolean)
  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur-lg backdrop-saturate-150 sm:px-6">
      <Button
        variant="ghost"
        size="icon"
        className="relative -ml-2 lg:hidden"
        onClick={onOpenMobileNav}
        aria-label={alerts.length ? `Abrir menú · ${alerts.join(' · ')}` : 'Abrir menú'}
      >
        <Menu className="size-5" />
        {alerts.length > 0 && (
          <span
            aria-hidden="true"
            data-menu-badge-dot
            className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary ring-2 ring-background"
          />
        )}
      </Button>
      <div className="min-w-0 flex-1">
        <Breadcrumbs />
      </div>
      <button
        type="button"
        onClick={onOpenCommand}
        className="group hidden h-9 w-64 items-center gap-2 rounded-lg border bg-card px-3 text-muted-foreground text-sm shadow-xs transition-[border-color,box-shadow,color,background-color] duration-200 hover:border-ring/40 hover:bg-accent/50 hover:text-foreground hover:shadow-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30 md:flex"
        // Nombre = texto visible + contexto para lectores (WCAG 2.5.3); el atajo, en
        // aria-keyshortcuts (las teclas dibujadas no forman parte del nombre).
        aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
      >
        <Search className="size-4 transition-colors group-hover:text-primary" aria-hidden="true" />
        <span className="flex-1 text-left">Buscar…</span>
        <span className="sr-only"> (búsqueda y comandos)</span>
        <span className="contents" aria-hidden="true">
          <Kbd>{MOD_KEY}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon"
        className="md:hidden"
        onClick={onOpenCommand}
        aria-label="Abrir búsqueda y comandos"
      >
        <Search className="size-[1.125rem]" />
      </Button>
    </header>
  )
}
