import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { ArrowLeft, CalendarDays } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { SkeletonSwap } from '@/motion/skeleton-swap'
import { appointmentDetailQuery } from '../queries'
import { isFinal } from '../status'
import { AppointmentForm } from './appointment-form'

const newRoute = getRouteApi('/_app/appointments/new')
const editRoute = getRouteApi('/_app/appointments/$id/edit')

export function NewAppointmentPage() {
  const search = newRoute.useSearch()
  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6">
      <PageHeader title="Nueva cita" description="Agenda una visita a una propiedad." />
      <AppointmentForm defaults={search} />
    </div>
  )
}

export function EditAppointmentPage() {
  const { id } = editRoute.useParams()
  const query = useQuery(appointmentDetailQuery(id))

  if (query.isError && !query.data) {
    return (
      <EmptyState
        icon={CalendarDays}
        title="No pudimos cargar la cita"
        description={query.error.message}
        actions={
          <Button asChild variant="outline">
            <Link to="/appointments">
              <ArrowLeft />
              Volver a citas
            </Link>
          </Button>
        }
      />
    )
  }

  const final = query.data && isFinal(query.data.status)

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6">
      <PageHeader
        title="Editar cita"
        description="Reprograma la visita, cambia la propiedad, el asesor o las notas."
      />
      <SkeletonSwap
        loading={query.isPending}
        skeleton={
          <div className="grid gap-6" aria-hidden="true">
            <Skeleton className="h-40 w-full rounded-2xl" />
            <Skeleton className="h-96 w-full rounded-2xl" />
          </div>
        }
      >
        {final ? (
          <EmptyState
            icon={CalendarDays}
            title="Esta cita ya terminó"
            description="Las citas realizadas, canceladas o sin asistencia no se pueden reprogramar. Agenda una nueva."
            actions={
              <Button asChild>
                <Link to="/appointments/new" search={{ leadId: query.data?.leadId }}>
                  Agendar otra visita
                </Link>
              </Button>
            }
          />
        ) : (
          query.data && <AppointmentForm appointment={query.data} />
        )}
      </SkeletonSwap>
    </div>
  )
}
