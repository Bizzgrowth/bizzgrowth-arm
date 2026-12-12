import {
  bogotaDate,
  colombianBusinessDaysBetween,
  DATA_REQUEST_TOPIC_LABELS,
  type LeadListItem,
} from '@inmobiliaria/contracts'
import { Scale } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { formatYmd } from '@/components/ui/date-field'
import { cn } from '@/lib/utils'

/*
 * Leyenda "Reclamo en trámite" / "Consulta en trámite" (Ley 1581 art. 15 num. 2) mientras el
 * titular tiene una solicitud abierta. Ámbar si faltan ≤ 3 días hábiles; rojo si vence hoy o ya
 * venció.
 */
export function DataRequestBadge({
  lead,
  compact = false,
  className,
}: {
  lead: Pick<LeadListItem, 'dataRequest'>
  compact?: boolean
  className?: string
}) {
  const r = lead.dataRequest
  if (!r) return null
  const left = colombianBusinessDaysBetween(bogotaDate(new Date()), r.dueOn)
  const label = r.kind === 'claim' ? 'Reclamo en trámite' : 'Consulta en trámite'
  return (
    <Badge
      variant={left <= 0 ? 'destructive' : left <= 3 ? 'warning' : 'outline'}
      className={cn(compact && 'h-5 px-1.5 text-[0.6875rem]', className)}
      title={`${DATA_REQUEST_TOPIC_LABELS[r.topic]} · responder a más tardar el ${formatYmd(r.dueOn)} (Ley 1581)`}
    >
      <Scale aria-hidden="true" />
      {compact ? label : `${label} · vence ${formatYmd(r.dueOn)}`}
    </Badge>
  )
}
