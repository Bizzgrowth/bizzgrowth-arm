import type { AppointmentStatus } from '@inmobiliaria/contracts'
import { Badge } from '@/components/ui/badge'
import { label } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { STATUS_DOT, STATUS_LABELS, STATUS_TONE } from '../status'

export function AppointmentStatusBadge({
  status,
  long = false,
  className,
}: {
  status: AppointmentStatus
  /** Texto explicativo para `pending_approval`. */
  long?: boolean
  className?: string
}) {
  return (
    <Badge variant={STATUS_TONE[status] ?? 'secondary'} className={className}>
      <span className={cn('size-1.5 rounded-full', STATUS_DOT[status])} aria-hidden="true" />
      {long && status === 'pending_approval'
        ? 'Pendiente de aprobación del propietario'
        : label(STATUS_LABELS, status)}
    </Badge>
  )
}
