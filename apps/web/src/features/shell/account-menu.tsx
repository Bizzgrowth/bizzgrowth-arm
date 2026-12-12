import type { UserRole } from '@inmobiliaria/contracts'
import { Link, useRouterState } from '@tanstack/react-router'
import {
  Building2,
  ChevronsUpDown,
  Keyboard,
  LogOut,
  Monitor,
  Moon,
  ShieldCheck,
  SunMedium,
  SunMoon,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ROLE_LABELS } from '@/features/auth/permissions'
import { useSession } from '@/features/auth/session'
import { useLogout } from '@/features/auth/use-logout'
import { usePermissions } from '@/features/auth/use-permissions'
import { useMessageSound } from '@/features/inbox/use-message-sound'
import { type Theme, useTheme } from '@/lib/theme'
import { cn, initials } from '@/lib/utils'
import { setShortcutsOpen } from './shortcuts-dialog'
import { sidebarFade } from './sidebar-classes'
import {
  counterPhrase,
  PLATFORM_CONSOLE_LABEL,
  PLATFORM_CONSOLE_PATH,
  pendingLabel,
  usePlatformConsole,
} from './use-platform-console'

const ROLE_SHORT: Record<UserRole, string> = {
  admin: 'Admin',
  agent: 'Agente',
  read_only: 'Lectura',
}
const roleVariant = { admin: 'gold', agent: 'soft', read_only: 'secondary' } as const

const THEMES: { value: Theme; label: string; icon: typeof SunMedium }[] = [
  { value: 'light', label: 'Claro', icon: SunMedium },
  { value: 'dark', label: 'Oscuro', icon: Moon },
  { value: 'system', label: 'Sistema', icon: Monitor },
]

/**
 * El mismo interruptor del altavoz de la Bandeja (una sola preferencia por usuario), para
 * apagar o encender el tono desde cualquier pantalla. El menú sigue abierto para ver el cambio.
 */
function SoundItem({ userId }: { userId: string }) {
  const sound = useMessageSound(userId)
  return (
    <DropdownMenuItem
      onSelect={(e) => {
        e.preventDefault()
        sound.toggle()
      }}
    >
      {sound.enabled ? <Volume2 /> : <VolumeX />}
      Sonido de mensajes
      <span className="ml-auto text-muted-foreground text-xs">
        {sound.enabled ? 'Activado' : 'Apagado'}
      </span>
    </DropdownMenuItem>
  )
}

/**
 * Tarjeta de cuenta al pie del sidebar (avatar, nombre, rol y tenant). Abre hacia arriba el
 * menú de la cuenta: Mi cuenta, Apariencia, Sonido de mensajes (con la Bandeja), Atajos de
 * teclado y Cerrar sesión. Es un menú NO modal: no bloquea el scroll ni el puntero del resto.
 */
export function AccountMenu({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean
  /** Se llama al navegar (cierra el drawer móvil). */
  onNavigate?: () => void
}) {
  const session = useSession()
  const logout = useLogout()
  const { theme, setTheme } = useTheme()
  const platform = usePlatformConsole()
  const { can } = usePermissions()
  // Mi cuenta se abre desde aquí; estando en ella, la tarjeta se ve activa (como un módulo).
  const onAccountPage = useRouterState({ select: (s) => s.location.pathname === '/mi-cuenta' })
  if (!session) return null
  const { user, tenant } = session

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-account-card
          aria-current={onAccountPage ? 'page' : undefined}
          className={cn(
            'group/account relative -mx-1 flex h-12 items-center overflow-hidden rounded-xl text-left outline-none',
            'transition-colors duration-150 hover:bg-primary/[0.08] dark:hover:bg-white/[0.06]',
            'data-[state=open]:bg-primary/[0.08] dark:data-[state=open]:bg-white/[0.06]',
            'focus-visible:ring-[3px] focus-visible:ring-ring/35',
            onAccountPage &&
              'bg-sidebar-active shadow-xs ring-1 ring-sidebar-border dark:ring-white/[0.06]',
          )}
        >
          <span className="grid size-12 shrink-0 place-items-center">
            <Avatar className="size-8 ring-2 ring-background" aria-hidden="true">
              {user.image && <AvatarImage src={user.image} alt="" />}
              <AvatarFallback>{initials(user.name)}</AvatarFallback>
            </Avatar>
          </span>
          {/* Nombre accesible = el texto visible (WCAG 2.5.3) + contexto solo para lectores. */}
          <span className="sr-only">Cuenta de </span>
          <span className={cn('grid w-[9.25rem] min-w-0 gap-0.5 leading-tight', sidebarFade)}>
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-semibold text-sm">{user.name}</span>
              <span
                className={cn(
                  'shrink-0 rounded-full px-1.5 py-px font-semibold text-[0.625rem] leading-4',
                  user.role === 'admin' && 'bg-gold/25 text-gold-foreground dark:text-gold',
                  user.role === 'agent' && 'bg-primary/12 text-primary',
                  user.role === 'read_only' && 'bg-muted text-muted-foreground',
                )}
              >
                {ROLE_SHORT[user.role]}
              </span>
            </span>
            <span className="truncate text-muted-foreground text-xs">{tenant.name}</span>
          </span>
          <span className="sr-only">: abrir menú</span>
          <ChevronsUpDown
            className={cn('mr-2.5 ml-auto size-4 shrink-0 text-muted-foreground', sidebarFade)}
            aria-hidden="true"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={collapsed ? 'right' : 'top'}
        align={collapsed ? 'end' : 'start'}
        sideOffset={collapsed ? 14 : 8}
        collisionPadding={12}
        className="w-64"
      >
        <DropdownMenuLabel className="flex items-center gap-3 px-2 py-2.5 font-normal">
          <Avatar className="size-10">
            {user.image && <AvatarImage src={user.image} alt="" />}
            <AvatarFallback className="text-sm">{initials(user.name)}</AvatarFallback>
          </Avatar>
          <div className="grid min-w-0 gap-0.5">
            <span className="truncate font-semibold text-foreground text-sm">{user.name}</span>
            <span className="truncate text-muted-foreground text-xs">{user.email}</span>
            <span className="mt-1 flex flex-wrap gap-1">
              <Badge variant={roleVariant[user.role]}>{ROLE_LABELS[user.role]}</Badge>
              {platform.visible && (
                <Badge variant="outline">
                  <ShieldCheck aria-hidden="true" />
                  Superadmin
                </Badge>
              )}
            </span>
          </div>
        </DropdownMenuLabel>
        <div className="mx-1 mb-1 flex items-center gap-2 rounded-md bg-muted/60 px-2 py-1.5 text-muted-foreground text-xs">
          <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{tenant.name}</span>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/mi-cuenta" search={{ tab: 'profile' }} onClick={onNavigate}>
            <UserRound />
            Mi cuenta
          </Link>
        </DropdownMenuItem>
        {platform.visible && (
          <DropdownMenuItem asChild>
            <Link to={PLATFORM_CONSOLE_PATH} onClick={onNavigate} data-platform-console-entry>
              <ShieldCheck className="text-gold-foreground dark:text-gold" />
              {PLATFORM_CONSOLE_LABEL}
              {platform.requests > 0 && (
                <span className="ml-auto min-w-5 rounded-full bg-primary px-1.5 text-center font-semibold text-[0.6875rem] text-primary-foreground tabular-nums leading-5">
                  <span aria-hidden="true">{pendingLabel(platform.requests)}</span>
                  <span className="sr-only">, {counterPhrase(platform.requests)}</span>
                </span>
              )}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <SunMoon />
            Apariencia
            <span className="ml-auto text-muted-foreground text-xs">
              {THEMES.find((t) => t.value === theme)?.label}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent sideOffset={6} className="w-44">
            <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
              {THEMES.map((t) => (
                <DropdownMenuRadioItem key={t.value} value={t.value}>
                  <t.icon />
                  {t.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {can('conversations:read') && <SoundItem userId={user.id} />}
        <DropdownMenuItem onSelect={() => setShortcutsOpen(true)}>
          <Keyboard />
          Atajos de teclado
          <DropdownMenuShortcut>?</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={logout.isPending}
          onSelect={(e) => {
            e.preventDefault()
            logout.mutate()
          }}
        >
          <LogOut />
          {logout.isPending ? 'Cerrando sesión…' : 'Cerrar sesión'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
