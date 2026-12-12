import type { PlatformOverview } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Building2, Inbox, type LucideIcon, ScrollText, ShieldCheck } from 'lucide-react'
import { useMemo } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { useSession } from '@/features/auth/session'
import { platformOverviewQuery } from '@/features/platform/overview-query'

export type PlatformNavPath =
  | '/plataforma/solicitudes'
  | '/plataforma/inmobiliarias'
  | '/plataforma/moderacion'
  | '/plataforma/auditoria'
  | '/plataforma/ia'

/** Qué contador lleva cada sección (ver `PlatformConsoleEntry`). */
type PlatformCounter = 'requests' | 'moderation'

export interface PlatformNavItem {
  to: PlatformNavPath
  label: string
  icon: LucideIcon
  counter?: PlatformCounter
  /** Palabras extra para la paleta de comandos. */
  keywords: string
}

/** Entrada principal (menú de la cuenta, pantalla de 2FA): directo a las solicitudes. */
export const PLATFORM_CONSOLE_PATH: PlatformNavPath = '/plataforma/solicitudes'
export const PLATFORM_CONSOLE_LABEL = 'Consola de plataforma'

/** Las secciones de la consola, en el orden de su barra (grupo «Plataforma» del sidebar). */
export const PLATFORM_NAV_ITEMS: readonly PlatformNavItem[] = [
  {
    to: '/plataforma/solicitudes',
    label: 'Solicitudes',
    icon: Inbox,
    counter: 'requests',
    keywords: 'publica con nosotros nuevas inmobiliarias aliadas',
  },
  {
    to: '/plataforma/inmobiliarias',
    label: 'Inmobiliarias',
    icon: Building2,
    keywords: 'tenants cuentas suspender portal',
  },
  {
    to: '/plataforma/moderacion',
    label: 'Moderación',
    icon: ShieldCheck,
    counter: 'moderation',
    keywords: 'revisión alertas contenido fotos videos',
  },
  {
    to: '/plataforma/ia',
    label: 'IA',
    icon: EmployeeIaIcon,
    keywords:
      'inteligencia artificial proveedores modelos claves saldo gasto tokens respaldo avisos',
  },
  {
    to: '/plataforma/auditoria',
    label: 'Auditoría',
    icon: ScrollText,
    keywords: 'registro historial acciones',
  },
]

/**
 * Alertas de moderación sin revisar (nada se retiene; el filtro solo avisa). El resumen
 * trae los mismos dos conteos que `GET /platform/moderation/alerts/count` (propiedades + fotos y
 * videos con alerta `open`), así el menú no hace una petición más.
 */
export function moderationAlerts(overview: PlatformOverview | undefined): number {
  const m = overview?.moderation
  return (m?.pendingProperties ?? 0) + (m?.mediaInReview ?? 0)
}

export interface PlatformConsoleEntry {
  /** Solo el superadministrador vigente (marca `platformAdmin` de la sesión) ve la consola. */
  visible: boolean
  /** Solicitudes de «Publica con nosotros» en estado nueva (0 mientras carga o si falla). */
  requests: number
  /** Alertas de moderación sin revisar (ver `moderationAlerts`). */
  moderation: number
}

/**
 * Consola de plataforma desde el panel: grupo del menú lateral y móvil, menú de la cuenta
 * y paleta de comandos. Para cualquier otra cuenta no existe (ni se pregunta a la API: la consola
 * responde 404 a quien no es superadministrador). Con la 2FA pendiente tampoco se piden los
 * conteos: la consola respondería 403 y la guarda de `/plataforma` lleva a activarla.
 */
export function usePlatformConsole(): PlatformConsoleEntry {
  const session = useSession()
  const visible = session?.user.platformAdmin === true
  const overview = useQuery({
    ...platformOverviewQuery,
    enabled: visible && session?.session.mfaSetupRequired !== true,
    // Los contadores se mantienen al día sin recargar (cada 2 min y al volver a la pestaña).
    refetchInterval: 120_000,
    refetchOnWindowFocus: true,
  })
  const data = visible ? overview.data : undefined
  const requests = data?.requests.new ?? 0
  const moderation = moderationAlerts(data)
  // Objeto estable (la paleta lo usa como dependencia de su `useMemo`).
  return useMemo(() => ({ visible, requests, moderation }), [visible, requests, moderation])
}

/** Valor del contador de una sección. */
export function counterOf(entry: PlatformConsoleEntry, counter?: PlatformCounter): number {
  return counter ? entry[counter] : 0
}

/** Texto del contador (`99+` a partir de 100). */
export function pendingLabel(n: number): string {
  return n > 99 ? '99+' : String(n)
}

/** Frase para lectores de pantalla y tooltips: «3 solicitudes nuevas», «1 alerta sin revisar». */
export function counterPhrase(n: number, counter: PlatformCounter = 'requests'): string {
  if (counter === 'moderation')
    return `${n} ${n === 1 ? 'alerta sin revisar' : 'alertas sin revisar'}`
  return `${n} ${n === 1 ? 'solicitud nueva' : 'solicitudes nuevas'}`
}
