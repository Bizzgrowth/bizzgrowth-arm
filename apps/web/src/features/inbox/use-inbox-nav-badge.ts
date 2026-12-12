import { useQuery } from '@tanstack/react-query'
import { usePermissions } from '@/features/auth/use-permissions'
import { inboxCountsQuery } from './queries'

/**
 * Contador de "sin leer" de la entrada «Bandeja» del menú (solo con `conversations:read`). Es la
 * misma consulta que el aviso de la pestaña: `InboxAlerts` la refresca con el bus en todo el panel.
 */
export function useInboxNavBadge(): { count: number; phrase: string } | undefined {
  const { can } = usePermissions()
  const enabled = can('conversations:read')
  const counts = useQuery(inboxCountsQuery({}, enabled))
  const n = counts.data?.unread ?? 0
  if (!enabled || n === 0) return undefined
  const label = n >= 99 ? 'Más de 99' : String(n)
  return {
    count: n,
    phrase: `${label} ${n === 1 ? 'conversación sin leer' : 'conversaciones sin leer'}`,
  }
}
