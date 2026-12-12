import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { usePermissions } from '@/features/auth/use-permissions'
import { usePageVisible } from '@/lib/use-page-visible'
import { inAppointments } from './appointment-alerts'
import { appointmentUnseenQuery, unseenPhrase } from './unseen'

/**
 * Contador «nuevas» de la entrada «Citas» del menú (solo con `appointments:read`). Es la
 * misma consulta que mantiene `AppointmentAlerts` con el bus. Estando en Citas a la vista no se
 * pinta: lo que llega se marca como visto al instante.
 */
export function useAppointmentsNavBadge(): { count: number; phrase: string } | undefined {
  const { can } = usePermissions()
  const enabled = can('appointments:read')
  const onPage = inAppointments(useRouterState({ select: (s) => s.location.pathname }))
  const visible = usePageVisible()
  const unseen = useQuery(appointmentUnseenQuery(enabled))
  const n = unseen.data?.count ?? 0
  if (!enabled || n === 0 || (onPage && visible)) return undefined
  return { count: n, phrase: unseenPhrase(n) }
}
