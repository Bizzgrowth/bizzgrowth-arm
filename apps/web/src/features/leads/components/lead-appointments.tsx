import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarDays, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { STATUS_TONE } from '@/features/appointments/status'
import { formatDateTime } from '@/features/properties/format'
import { APPOINTMENT_STATUS_LABELS, label } from '@/lib/labels'
import { appointmentChangeText } from '../activity-labels'
import { leadAppointmentsQuery } from '../queries'

/** Citas del lead (las más recientes primero). */
export function LeadAppointments({ leadId, canWrite }: { leadId: string; canWrite: boolean }) {
  const { data, isPending } = useQuery(leadAppointmentsQuery(leadId))
  return (
    <Card>
      <CardHeader>
        <CardTitle>Citas</CardTitle>
        {canWrite && (
          <CardAction>
            <Button size="sm" variant="outline" asChild>
              <Link to="/appointments/new" search={{ leadId }}>
                <Plus />
                Agendar
              </Link>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {isPending ? (
          <div className="grid gap-2" aria-hidden="true">
            <Skeleton className="h-12 w-full rounded-xl" />
            <Skeleton className="h-12 w-full rounded-xl" />
          </div>
        ) : data && data.length > 0 ? (
          <ul className="grid gap-2">
            {data.map((a) => (
              <li key={a.id}>
                <Link
                  to="/appointments/$id"
                  params={{ id: a.id }}
                  className="flex items-center gap-3 rounded-xl border p-2.5 transition-[background-color,translate] hover:-translate-y-px hover:bg-muted/40 motion-reduce:hover:translate-y-0"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <CalendarDays className="size-4" aria-hidden="true" />
                  </span>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="font-medium text-sm">{formatDateTime(a.scheduledAt)}</span>
                    <span className="truncate text-muted-foreground text-xs">
                      {a.property?.title ?? 'Sin propiedad'}
                    </span>
                    {/* Quién la agendó (o la reprogramó/canceló por última vez). */}
                    {a.lastChange && (
                      <span
                        className="text-muted-foreground text-xs"
                        data-testid="appointment-change"
                      >
                        {appointmentChangeText(a.lastChange)}
                      </span>
                    )}
                  </span>
                  <Badge variant={STATUS_TONE[a.status] ?? 'secondary'}>
                    {label(APPOINTMENT_STATUS_LABELS, a.status)}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-4 text-center text-muted-foreground text-sm">Sin citas agendadas.</p>
        )}
      </CardContent>
    </Card>
  )
}
