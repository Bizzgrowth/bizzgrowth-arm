import type { EscalationPriority, EscalationStatus } from '@inmobiliaria/contracts'
import { AlertTriangle, CheckCircle2, CircleDot, Flame, Lock, Timer } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { ESCALATION_PRIORITY_LABELS, ESCALATION_STATUS_LABELS, label } from '@/lib/labels'
import { cn } from '@/lib/utils'

const priorityVariant = {
  normal: 'secondary',
  high: 'warning',
  critical: 'destructive',
} as const

/** Prioridad: normal / alta / crítica (la crítica late suavemente; sin animación si se reduce). */
export function PriorityBadge({
  priority,
  className,
}: {
  priority: EscalationPriority
  className?: string
}) {
  return (
    <Badge variant={priorityVariant[priority]} className={cn('gap-1', className)}>
      {priority === 'critical' ? (
        <span className="relative flex size-2" aria-hidden="true">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-60 motion-reduce:hidden" />
          <span className="relative inline-flex size-2 rounded-full bg-destructive" />
        </span>
      ) : priority === 'high' ? (
        <Flame aria-hidden="true" />
      ) : null}
      {label(ESCALATION_PRIORITY_LABELS, priority)}
    </Badge>
  )
}

const statusMeta = {
  open: { variant: 'destructive', icon: AlertTriangle },
  in_progress: { variant: 'soft', icon: Timer },
  resolved: { variant: 'success', icon: CheckCircle2 },
  closed: { variant: 'secondary', icon: Lock },
} as const

export function StatusBadge({
  status,
  className,
}: {
  status: EscalationStatus
  className?: string
}) {
  const meta = statusMeta[status] ?? { variant: 'outline', icon: CircleDot }
  const Icon = meta.icon
  return (
    <Badge variant={meta.variant} className={className}>
      <Icon aria-hidden="true" />
      {label(ESCALATION_STATUS_LABELS, status)}
    </Badge>
  )
}

/** Color de la franja lateral de una tarjeta según prioridad. */
export const priorityStripe: Record<EscalationPriority, string> = {
  normal: 'bg-border',
  high: 'bg-warning',
  critical: 'bg-destructive',
}
