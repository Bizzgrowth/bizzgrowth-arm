import { Link } from '@tanstack/react-router'
import { CalendarCheck2, CalendarClock, CalendarCog, type LucideIcon } from 'lucide-react'
import { LayoutGroup, m } from 'motion/react'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import type { Permission } from '@/features/auth/permissions'
import { cn } from '@/lib/utils'
import { spring } from '@/motion/presets'

type AppointmentsPath = '/appointments' | '/appointments/availability' | '/appointments/agenda'

/**
 * Secciones del módulo Citas: las citas, la disponibilidad combinada y la configuración de
 * la agenda de visitas (antes Configuración › Agenda de visitas; `settings:read`, como antes).
 */
export const APPOINTMENTS_SECTIONS: {
  to: AppointmentsPath
  label: string
  icon: LucideIcon
  permission?: Permission
}[] = [
  { to: '/appointments', label: 'Citas', icon: CalendarCheck2 },
  { to: '/appointments/availability', label: 'Disponibilidad', icon: CalendarClock },
  {
    to: '/appointments/agenda',
    label: 'Agenda de visitas',
    icon: CalendarCog,
    permission: 'settings:read',
  },
]

/** Navegación entre las secciones de Citas: enlaces (cada una es su ruta), con indicador animado. */
export function AppointmentsNav({ className }: { className?: string }) {
  const can = useContractPermission()
  const items = APPOINTMENTS_SECTIONS.filter((s) => !s.permission || can(s.permission))
  return (
    <LayoutGroup id="appointments-nav">
      <nav aria-label="Secciones de Citas" className={cn('min-w-0', className)}>
        {/* Móvil: las tres a ancho completo y sin iconos (caben a 390 px sin desplazar). */}
        <ul className="flex h-10 w-full items-center gap-0.5 overflow-x-auto rounded-xl bg-muted p-1 [scrollbar-width:none] sm:inline-flex sm:w-auto sm:max-w-full">
          {items.map((s) => (
            <li key={s.to} className="h-full flex-auto sm:flex-none sm:shrink-0">
              <Link
                to={s.to}
                activeOptions={{ exact: true, includeSearch: false }}
                className={cn(
                  'relative flex h-full items-center justify-center gap-2 whitespace-nowrap rounded-lg px-1.5 font-medium text-muted-foreground text-sm outline-none sm:px-3',
                  'transition-colors duration-200 hover:text-foreground data-[status=active]:text-foreground',
                  'focus-visible:ring-[3px] focus-visible:ring-ring/30',
                )}
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <m.span
                        layoutId="appointments-nav-indicator"
                        aria-hidden="true"
                        transition={spring.snappy}
                        className="absolute inset-0 rounded-lg bg-card shadow-sm dark:bg-accent"
                      />
                    )}
                    <s.icon
                      className={cn(
                        'relative z-10 hidden size-4 shrink-0 sm:block',
                        isActive && 'text-primary',
                      )}
                      aria-hidden="true"
                    />
                    <span className="relative z-10">{s.label}</span>
                  </>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </LayoutGroup>
  )
}
