import { Link, useRouterState } from '@tanstack/react-router'
import { PanelLeft } from 'lucide-react'
import { type ReactElement, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppointmentsNavBadge } from '@/features/appointments/use-appointments-nav-badge'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { useInboxNavBadge } from '@/features/inbox/use-inbox-nav-badge'
import { cn } from '@/lib/utils'
import { AccountMenu } from './account-menu'
import { BrandMark } from './brand'
import { NAV_GROUPS, type NavItem, navItemVisible, SETTINGS_NAV_ITEM } from './nav-items'
import { MOD_KEY } from './shortcuts'
import { SIDEBAR_WIDTH, sidebarFade } from './sidebar-classes'
import {
  counterOf,
  counterPhrase,
  PLATFORM_NAV_ITEMS,
  type PlatformNavPath,
  pendingLabel,
  usePlatformConsole,
} from './use-platform-console'
import { useSidebarCollapsed } from './use-sidebar-state'

/**
 * Tooltip que solo se muestra con el sidebar contraído. Siempre se monta (el árbol no cambia al
 * contraer/expandir: nada se remonta ni "salta"); fuera del modo contraído queda cerrado.
 */
function CollapsedTooltip({
  enabled,
  label,
  children,
}: {
  enabled: boolean
  label: string
  children: ReactElement
}) {
  const [open, setOpen] = useState(false)
  // Expandido, el tooltip NO guarda «abierto»: si guardara el hover de cuando estaba expandido,
  // al contraer aparecerían todos los nombres de golpe, flotando, sin un «salir» que los cierre.
  useEffect(() => {
    if (!enabled) setOpen(false)
  }, [enabled])
  return (
    <Tooltip open={enabled && open} onOpenChange={(next) => setOpen(enabled && next)}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={10}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * Fondo del ítem activo. Es una caja con `inset-0`/`inset-x-0`: su ancho SIEMPRE sale del CSS del
 * contenedor (sigue la transición del sidebar sin medir nada en JS ni transformaciones de escala).
 */
function ActiveSurface({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <span
      aria-hidden="true"
      data-nav-indicator
      style={style}
      className={cn(
        'pointer-events-none absolute rounded-lg bg-sidebar-active shadow-xs ring-1 ring-sidebar-border dark:ring-white/[0.06]',
        className,
      )}
    >
      <span className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-primary transition-opacity duration-150 group-data-[collapsed=true]/sidebar:opacity-0" />
    </span>
  )
}

/** Destino del sidebar: un módulo del panel o una sección de la consola de plataforma. */
type SidebarItem = Pick<NavItem, 'label' | 'icon'> & { to: NavItem['to'] | PlatformNavPath }

function SidebarLink({
  item,
  collapsed,
  staticIndicator = false,
  badge,
  tone,
  onNavigate,
}: {
  item: SidebarItem
  collapsed: boolean
  /** Pinta su propio fondo activo (ítems fuera de la lista con indicador deslizante). */
  staticIndicator?: boolean
  /**
   * Contador a la derecha (con el sidebar contraído, un punto sobre el icono); `phrase` es lo que
   * oyen los lectores y muestra el tooltip («3 solicitudes nuevas»). Con `count` 0 no se pinta.
   */
  badge?: { count: number; phrase: string }
  /** `platform`: icono con el tono de marca, para distinguir la consola de los módulos. */
  tone?: 'platform'
  onNavigate?: () => void
}) {
  const Icon = item.icon
  const count = badge?.count ?? 0
  const name = count > 0 ? `${item.label} · ${badge?.phrase}` : item.label
  return (
    <li>
      <CollapsedTooltip enabled={collapsed} label={name}>
        <Link
          to={item.to}
          onClick={onNavigate}
          aria-label={collapsed ? name : undefined}
          data-nav-item
          className={cn(
            'group/link relative flex h-10 w-full items-center overflow-hidden rounded-lg font-medium text-sm outline-none',
            'text-sidebar-foreground/80 transition-colors duration-150',
            'hover:bg-primary/[0.08] hover:text-foreground dark:hover:bg-white/[0.06]',
            'focus-visible:ring-[3px] focus-visible:ring-ring/35',
            'data-[status=active]:text-foreground data-[status=active]:hover:bg-transparent',
          )}
        >
          {({ isActive }) => (
            <>
              {isActive && staticIndicator && <ActiveSurface className="inset-0 animate-fade-in" />}
              <span className="relative z-10 grid size-10 shrink-0 place-items-center">
                <Icon
                  className={cn(
                    'size-[1.125rem] transition-[color,scale] duration-200 ease-(--ease-spring) group-hover/link:scale-110 motion-reduce:group-hover/link:scale-100',
                    isActive
                      ? 'text-primary'
                      : tone === 'platform'
                        ? 'text-gold-foreground group-hover/link:text-primary dark:text-gold'
                        : 'text-muted-foreground group-hover/link:text-primary',
                  )}
                  aria-hidden="true"
                />
                {count > 0 && (
                  <span
                    aria-hidden="true"
                    data-nav-badge-dot
                    className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary opacity-0 ring-2 ring-sidebar transition-opacity duration-200 group-data-[collapsed=true]/sidebar:opacity-100"
                  />
                )}
              </span>
              <span className={cn('relative z-10 pr-3', sidebarFade)}>{item.label}</span>
              {count > 0 && (
                <span
                  data-nav-badge
                  className={cn(
                    'relative z-10 mr-2.5 ml-auto min-w-5 shrink-0 rounded-full bg-primary px-1.5 text-center font-semibold text-[0.6875rem] text-primary-foreground tabular-nums leading-5',
                    sidebarFade,
                  )}
                >
                  <span aria-hidden="true">{pendingLabel(count)}</span>
                  <span className="sr-only">, {badge?.phrase}</span>
                </span>
              )}
            </>
          )}
        </Link>
      </CollapsedTooltip>
    </li>
  )
}

/** Lista de navegación filtrada por permisos (se reutiliza en el drawer móvil). */
export function SidebarNav({
  collapsed = false,
  idPrefix,
  onNavigate,
}: {
  collapsed?: boolean
  idPrefix: string
  onNavigate?: () => void
}) {
  const { can } = usePermissions()
  const platform = usePlatformConsole()
  const inboxBadge = useInboxNavBadge()
  const appointmentsBadge = useAppointmentsNavBadge()
  const navRef = useRef<HTMLElement>(null)
  const pathname = useRouterState({ select: (st) => st.location.pathname })
  const [active, setActive] = useState<{ top: number; animate: boolean } | null>(null)
  // Posición vertical del ítem activo (offsetTop: no depende del ancho → no se re-mide al
  // contraer). El primer posicionamiento no se anima; los siguientes se deslizan.
  // biome-ignore lint/correctness/useExhaustiveDependencies: se recalcula al cambiar de ruta o de permisos
  useLayoutEffect(() => {
    const el = navRef.current?.querySelector<HTMLElement>('[data-nav-item][data-status="active"]')
    setActive((prev) => (el ? { top: el.offsetTop, animate: prev !== null } : null))
  }, [pathname, can])
  return (
    <nav ref={navRef} aria-label="Navegación principal" className="relative grid grid-cols-1 gap-2">
      <ActiveSurface
        className={cn(
          'inset-x-0 top-0 h-10',
          active?.animate &&
            'transition-[translate,opacity] duration-300 ease-(--ease-out-expo) motion-reduce:transition-none',
          !active && 'opacity-0',
        )}
        style={{ translate: `0 ${active?.top ?? 0}px` }}
      />
      {NAV_GROUPS.map((group, gi) => {
        const items = group.items.filter((i) => navItemVisible(i, can))
        if (items.length === 0) return null
        const titleId = `nav-group-${idPrefix}-${gi}`
        return (
          <div key={group.label || gi} className="grid grid-cols-1">
            {group.label && <NavGroupTitle id={titleId} label={group.label} />}
            <ul
              className="grid grid-cols-1 gap-0.5"
              aria-labelledby={group.label ? titleId : undefined}
            >
              {items.map((item) => (
                <SidebarLink
                  key={item.to}
                  item={item}
                  badge={
                    item.to === '/bandeja'
                      ? inboxBadge
                      : item.to === '/appointments'
                        ? appointmentsBadge
                        : undefined
                  }
                  collapsed={collapsed}
                  onNavigate={onNavigate}
                />
              ))}
            </ul>
          </div>
        )
      })}
      {platform.visible && (
        <div className="grid grid-cols-1" data-nav-platform>
          <NavGroupTitle id={`nav-group-${idPrefix}-platform`} label="Plataforma" />
          <ul
            className="grid grid-cols-1 gap-0.5"
            aria-labelledby={`nav-group-${idPrefix}-platform`}
          >
            {PLATFORM_NAV_ITEMS.map((item) => {
              const count = counterOf(platform, item.counter)
              return (
                <SidebarLink
                  key={item.to}
                  item={item}
                  collapsed={collapsed}
                  badge={{ count, phrase: counterPhrase(count, item.counter) }}
                  tone="platform"
                  onNavigate={onNavigate}
                />
              )
            })}
          </ul>
        </div>
      )}
    </nav>
  )
}

/** Título de un grupo del sidebar; con el sidebar contraído se convierte en un separador corto. */
function NavGroupTitle({ id, label }: { id: string; label: string }) {
  return (
    <div className="relative h-8" data-nav-group-title>
      <p
        id={id}
        className={cn(
          'absolute bottom-1.5 left-3 font-semibold text-[0.6875rem] text-muted-foreground uppercase tracking-[0.08em]',
          sidebarFade,
        )}
      >
        {label}
      </p>
      <span
        aria-hidden="true"
        className="absolute bottom-3 left-3 h-px w-4 bg-sidebar-border opacity-0 transition-opacity duration-200 group-data-[collapsed=true]/sidebar:opacity-100"
      />
    </div>
  )
}

/** Configuración (siempre abajo, si el rol ve alguna sección) + tarjeta de cuenta (Mi cuenta). */
export function SidebarFooter({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const { can } = usePermissions()
  return (
    <div className="grid shrink-0 grid-cols-1 gap-1.5 border-sidebar-border border-t px-3 pt-2.5 pb-3">
      {navItemVisible(SETTINGS_NAV_ITEM, can) && (
        <ul className="grid grid-cols-1" aria-label="Ajustes">
          <SidebarLink
            item={SETTINGS_NAV_ITEM}
            collapsed={collapsed}
            staticIndicator
            onNavigate={onNavigate}
          />
        </ul>
      )}
      <AccountMenu collapsed={collapsed} onNavigate={onNavigate} />
    </div>
  )
}

/** Botón de contraer/expandir (Ctrl/⌘ + B). Con el sidebar contraído aparece sobre la marca. */
function SidebarToggle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const label = collapsed ? 'Expandir menú' : 'Contraer menú'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onToggle}
          aria-label={label}
          aria-expanded={!collapsed}
          aria-keyshortcuts={MOD_KEY === '⌘' ? 'Meta+B' : 'Control+B'}
          data-sidebar-toggle
          className={cn(
            'absolute top-3 right-3 z-10 grid size-10 place-items-center rounded-lg text-muted-foreground outline-none',
            'transition-[background-color,color,opacity] duration-150 hover:bg-primary/[0.08] hover:text-foreground dark:hover:bg-white/[0.06]',
            'focus-visible:ring-[3px] focus-visible:ring-ring/35',
            collapsed &&
              'opacity-0 group-hover/header:opacity-100 focus-visible:opacity-100 bg-sidebar',
          )}
        >
          <PanelLeft className="size-[1.125rem]" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={10} className="flex items-center gap-2">
        {label}
        <span className="flex gap-0.5">
          <Kbd className="border-background/20 bg-background/15 text-background">{MOD_KEY}</Kbd>
          <Kbd className="border-background/20 bg-background/15 text-background">B</Kbd>
        </span>
      </TooltipContent>
    </Tooltip>
  )
}

export function SidebarHeader({
  collapsed = false,
  onToggle,
}: {
  collapsed?: boolean
  /** Sin `onToggle` (drawer móvil) no se muestra el botón de contraer. */
  onToggle?: () => void
}) {
  const session = useSession()
  return (
    <div className="group/header relative flex h-16 shrink-0 items-center border-sidebar-border border-b px-3">
      <Link
        to="/dashboard"
        className="flex min-w-0 items-center overflow-hidden rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/35"
      >
        <span
          className={cn(
            'grid size-10 shrink-0 place-items-center transition-opacity duration-150',
            onToggle &&
              collapsed &&
              'group-hover/header:opacity-0 group-has-[[data-sidebar-toggle]:focus-visible]/header:opacity-0',
          )}
        >
          <BrandMark logoUrl={session?.tenant.logoUrl} size={32} />
        </span>
        <span className={cn('grid w-[8.75rem] min-w-0 pl-2 leading-tight', sidebarFade)}>
          <span className="truncate font-display font-semibold text-sm">
            {session?.tenant.name ?? 'Bizzgrowth ARM'}
          </span>
          {/* Nombre del enlace = el texto visible (WCAG 2.5.3): "<inmobiliaria>: ir al dashboard". */}
          <span className="truncate text-muted-foreground text-xs" aria-hidden="true">
            Bizzgrowth ARM
          </span>
          <span className="sr-only">: ir al dashboard</span>
        </span>
      </Link>
      {onToggle && <SidebarToggle collapsed={collapsed} onToggle={onToggle} />}
    </div>
  )
}

/** Sidebar de escritorio, contraíble (Ctrl/⌘ + B); estado persistido en localStorage. */
export function AppSidebar() {
  const { collapsed, toggle } = useSidebarCollapsed()
  return (
    <aside
      data-collapsed={collapsed}
      aria-label="Barra lateral"
      className="group/sidebar relative z-30 hidden h-dvh shrink-0 flex-col overflow-clip border-sidebar-border border-r bg-sidebar transition-[width] duration-[260ms] ease-(--ease-sidebar) lg:flex"
      style={{ width: collapsed ? SIDEBAR_WIDTH.collapsed : SIDEBAR_WIDTH.expanded }}
    >
      <SidebarHeader collapsed={collapsed} onToggle={toggle} />
      <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 pt-3 pb-4 [scrollbar-width:none]">
        <SidebarNav collapsed={collapsed} idPrefix="sidebar" />
      </div>
      <SidebarFooter collapsed={collapsed} />
    </aside>
  )
}
