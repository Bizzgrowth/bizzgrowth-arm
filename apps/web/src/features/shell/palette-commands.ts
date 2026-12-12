import { useNavigate } from '@tanstack/react-router'
import {
  CalendarPlus,
  Keyboard,
  LogOut,
  type LucideIcon,
  Monitor,
  Moon,
  PanelLeft,
  Plus,
  Sparkles,
  SunMedium,
  UserPlus,
  UserRoundPlus,
} from 'lucide-react'
import { useMemo } from 'react'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { openAssistant } from '@/features/assistant/store'
import type { Permission } from '@/features/auth/permissions'
import { useLogout } from '@/features/auth/use-logout'
import { usePermissions } from '@/features/auth/use-permissions'
import { useBillingHidden } from '@/features/billing/visibility'
import { useTheme } from '@/lib/theme'
import { NAV_ITEMS, navItemVisible } from './nav-items'
import { sectionPaletteItems } from './palette-sections'
import { setShortcutsOpen } from './shortcuts-dialog'
import {
  counterOf,
  counterPhrase,
  PLATFORM_NAV_ITEMS,
  usePlatformConsole,
} from './use-platform-console'
import { useSidebarCollapsed } from './use-sidebar-state'

export type PaletteGroup =
  | 'Ir a'
  | 'Crear'
  | 'Secciones'
  | 'Plataforma'
  | 'Acciones'
  | 'Leads'
  | 'Propiedades'
  | 'Propietarios'
  | 'Más resultados'
  | 'Búsqueda'

export interface PaletteItem {
  id: string
  label: string
  /** Segunda línea (datos: estado, teléfono, ciudad…). */
  detail?: string
  group: PaletteGroup
  icon: LucideIcon
  keywords?: string
  /** Resalta el texto buscado en la etiqueta (resultados de datos). */
  highlight?: boolean
  run: () => void
}

/** Atajos de creación: solo con el permiso de escritura del módulo (misma matriz que la API). */
const CREATE: { id: string; label: string; icon: LucideIcon; permission: Permission }[] = [
  { id: 'new-lead', label: 'Nuevo lead', icon: UserPlus, permission: 'leads:write' },
  { id: 'new-property', label: 'Nueva propiedad', icon: Plus, permission: 'properties:write' },
  {
    id: 'new-appointment',
    label: 'Agendar una cita',
    icon: CalendarPlus,
    permission: 'appointments:write',
  },
  { id: 'new-owner', label: 'Nuevo propietario', icon: UserRoundPlus, permission: 'owners:write' },
]

const PLATFORM_KEYWORDS = 'plataforma consola superadministrador superadmin'

/**
 * Comandos fijos de la paleta (módulos, creación, secciones y acciones), filtrados por los
 * permisos del rol igual que el menú lateral: lo que el rol no puede ver no aparece.
 */
export function usePaletteCommands(close: () => void): PaletteItem[] {
  const navigate = useNavigate()
  const { can } = usePermissions()
  const canContract = useContractPermission()
  const billingHidden = useBillingHidden(canContract('billing:read'))
  const { setTheme } = useTheme()
  const { toggle: toggleSidebar } = useSidebarCollapsed()
  const logout = useLogout()
  const platform = usePlatformConsole()

  return useMemo<PaletteItem[]>(() => {
    const go = (fn: () => void) => () => {
      close()
      fn()
    }
    const createRun: Record<string, () => void> = {
      'new-lead': () => void navigate({ to: '/leads/new' }),
      'new-property': () => void navigate({ to: '/properties/new' }),
      'new-appointment': () => void navigate({ to: '/appointments/new' }),
      'new-owner': () => void navigate({ to: '/owners', search: { new: true } }),
    }
    return [
      ...NAV_ITEMS.filter((i) => navItemVisible(i, can)).map<PaletteItem>((i) => ({
        id: i.to,
        label: i.label,
        group: 'Ir a',
        icon: i.icon,
        keywords: i.keywords,
        run: go(() => void navigate({ to: i.to })),
      })),
      // Consola de plataforma: sus 4 secciones, solo para el superadministrador.
      ...(platform.visible
        ? PLATFORM_NAV_ITEMS.map<PaletteItem>((sec) => {
            const count = counterOf(platform, sec.counter)
            return {
              id: sec.to,
              label: `Plataforma › ${sec.label}`,
              detail: count > 0 ? counterPhrase(count, sec.counter) : undefined,
              group: 'Plataforma',
              icon: sec.icon,
              keywords: `${PLATFORM_KEYWORDS} ${sec.keywords}`,
              run: go(() => void navigate({ to: sec.to })),
            }
          })
        : []),
      ...CREATE.filter((c) => can(c.permission)).map<PaletteItem>((c) => ({
        id: c.id,
        label: c.label,
        group: 'Crear',
        icon: c.icon,
        keywords: 'crear nuevo nueva agregar añadir',
        run: go(createRun[c.id] ?? (() => {})),
      })),
      ...sectionPaletteItems({ can: canContract, billingHidden, navigate, go }),
      ...(canContract('dashboard:chat')
        ? [
            {
              id: 'assistant',
              label: 'Abrir asistente IA',
              group: 'Acciones',
              icon: Sparkles,
              keywords: 'ia chat preguntar datos inteligencia artificial',
              run: go(openAssistant),
            } satisfies PaletteItem,
          ]
        : []),
      ...(
        [
          ['light', 'Tema claro', SunMedium],
          ['dark', 'Tema oscuro', Moon],
          ['system', 'Tema del sistema', Monitor],
        ] as const
      ).map<PaletteItem>(([value, label, icon]) => ({
        id: `theme-${value}`,
        label,
        group: 'Acciones',
        icon,
        keywords: 'apariencia tema oscuro claro dark light',
        run: go(() => setTheme(value)),
      })),
      {
        id: 'sidebar',
        label: 'Contraer o expandir el menú lateral',
        group: 'Acciones',
        icon: PanelLeft,
        keywords: 'sidebar barra lateral menú',
        run: go(toggleSidebar),
      },
      {
        id: 'shortcuts',
        label: 'Ver atajos de teclado',
        group: 'Acciones',
        icon: Keyboard,
        keywords: 'teclado atajos shortcuts ayuda',
        run: go(() => setShortcutsOpen(true)),
      },
      {
        id: 'logout',
        label: 'Cerrar sesión',
        group: 'Acciones',
        icon: LogOut,
        keywords: 'salir logout',
        run: go(() => logout.mutate()),
      },
    ]
  }, [can, canContract, billingHidden, navigate, close, setTheme, toggleSidebar, logout, platform])
}
