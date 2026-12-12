import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowRight, ClipboardCheck } from 'lucide-react'
import { appointmentPendingOutcomeQuery } from '@/features/appointments/queries'
import { OPEN_STATUSES } from '@/features/appointments/status'
import { usePermissions } from '@/features/auth/use-permissions'

/**
 * Pie de "Próximas citas": visitas de días anteriores sin resultado (mismo conteo y filtro que el
 * aviso de /appointments). Solo para quien puede registrarlo.
 */
export function PendingOutcomeLink() {
  const { can } = usePermissions()
  const allowed = can('appointments:write')
  const { data: count = 0 } = useQuery({ ...appointmentPendingOutcomeQuery(), enabled: allowed })
  if (!allowed || count === 0) return null
  return (
    <Link
      to="/appointments"
      search={{ when: 'past', status: [...OPEN_STATUSES] }}
      className="mt-3 flex items-center gap-2.5 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-sm outline-none transition-colors hover:bg-warning/15 focus-visible:ring-[3px] focus-visible:ring-ring/30"
    >
      <ClipboardCheck
        className="size-4 shrink-0 text-warning-foreground dark:text-warning"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        {count === 1 ? '1 visita pasada sin resultado' : `${count} visitas pasadas sin resultado`}
      </span>
      <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
    </Link>
  )
}
