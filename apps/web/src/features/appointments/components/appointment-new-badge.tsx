import type { AppointmentUnseenItem } from '@inmobiliaria/contracts'
import { Badge } from '@/components/ui/badge'
import { formatTime } from '@/features/properties/format'
import { cn } from '@/lib/utils'
import { changeAuthor, changeLabel } from '../unseen'

const VERB: Record<AppointmentUnseenItem['kind'], string> = {
  created: 'Agendada',
  rescheduled: 'Reprogramada',
  cancelled: 'Cancelada',
}

/**
 * «Nueva · Empleado IA» (o «Reprogramada · Laura», «Cancelada · Portal») en la tarjeta de
 * una cita que llegó desde la última visita a Citas. Se ve durante toda la visita.
 */
export function AppointmentNewBadge({
  mark,
  className,
}: {
  mark: AppointmentUnseenItem
  className?: string
}) {
  const who = changeAuthor(mark)
  return (
    <Badge variant="default" data-appointment-new className={cn('max-w-full', className)}>
      <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
        <span className="absolute inset-0 animate-ping rounded-full bg-primary-foreground opacity-70 [animation-iteration-count:3] motion-reduce:hidden" />
        <span className="relative size-1.5 rounded-full bg-primary-foreground" />
      </span>
      <span className="truncate" aria-hidden="true">
        {changeLabel(mark)} · {who}
      </span>
      <span className="sr-only">
        {changeLabel(mark)}: {VERB[mark.kind].toLowerCase()} por {who} a las {formatTime(mark.at)}
      </span>
    </Badge>
  )
}
