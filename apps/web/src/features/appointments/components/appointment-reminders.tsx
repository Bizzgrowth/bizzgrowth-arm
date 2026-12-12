import type {
  AppointmentReminder,
  AppointmentReminders as AppointmentRemindersPlan,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { BellRing, Check } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { appointmentRemindersQuery } from '../queries'
import { remindersSummary, reminderValue } from '../reminder-text'

/*
 * Recordatorios de la cita según el nodo «Recordatorios y confirmación» publicado, la franja
 * de la Ley 2300 y cuándo se agendó: el mismo plan que recibió el Empleado IA al agendar. Una cita
 * pedida para mañana muestra «Omitido: agendada muy cerca» en el primero y el SÍ/NO en el final.
 */

function Row({ title, reminder }: { title: string; reminder: AppointmentReminder }) {
  const skipped = reminder.status !== 'planned' && reminder.status !== 'sent'
  return (
    // En el celular, la etiqueta arriba y el valor debajo (sin partir «Omitido: …» en dos líneas).
    <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
      <dt className="grid gap-0.5">
        <span className="text-muted-foreground">{title}</span>
        <span className="text-muted-foreground/80 text-xs">
          {reminder.hoursBefore} h antes de la visita
        </span>
      </dt>
      <dd className="flex flex-wrap items-center gap-2 sm:grid sm:justify-items-end sm:gap-1 sm:text-right">
        <span
          className={cn(
            'inline-flex items-center gap-1 font-medium',
            reminder.status === 'sent' && 'text-success',
            skipped && 'text-muted-foreground',
          )}
        >
          {reminder.status === 'sent' && <Check className="size-4" aria-hidden="true" />}
          {reminderValue(reminder)}
        </span>
        {reminder.confirmation && (
          <Badge variant="soft" title="Le pide al cliente responder SÍ o NO">
            Pide SÍ/NO
          </Badge>
        )}
      </dd>
    </div>
  )
}

function summaryOf(plan: AppointmentRemindersPlan): string {
  const text = remindersSummary(plan)
  return plan.pendingApproval
    ? `Si el propietario aprueba: ${text}`
    : text.charAt(0).toUpperCase() + text.slice(1)
}

export function AppointmentReminders({ appointmentId }: { appointmentId: string }) {
  const query = useQuery(appointmentRemindersQuery(appointmentId))
  const plan = query.data
  // Cita cerrada (cancelada, realizada, pasada) sin nada enviado: no hay nada que mostrar.
  if (plan && !plan.active && plan.first.status !== 'sent' && plan.final.status !== 'sent') {
    return null
  }
  if (query.isError) return null
  return (
    <Card data-testid="appointment-reminders">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-4 text-muted-foreground" aria-hidden="true" />
          Recordatorios
        </CardTitle>
        {plan ? (
          <CardDescription>{summaryOf(plan)}</CardDescription>
        ) : (
          <Skeleton className="h-4 w-56" />
        )}
      </CardHeader>
      <CardContent>
        {plan ? (
          <dl className="grid gap-3 text-sm">
            <Row title="Primer recordatorio" reminder={plan.first} />
            <Row title="Recordatorio final" reminder={plan.final} />
          </dl>
        ) : (
          <div className="grid gap-3" aria-hidden="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        )}
      </CardContent>
    </Card>
  )
}
