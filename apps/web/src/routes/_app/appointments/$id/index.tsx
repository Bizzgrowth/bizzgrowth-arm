import { createFileRoute } from '@tanstack/react-router'
import { AppointmentDetailPage } from '@/features/appointments/components/appointment-detail-page'

export const Route = createFileRoute('/_app/appointments/$id/')({
  staticData: { crumb: 'Detalle', parent: '/appointments' },
  head: () => ({ meta: [{ title: 'Detalle de la cita · Bizzgrowth ARM' }] }),
  component: AppointmentDetailPage,
})
