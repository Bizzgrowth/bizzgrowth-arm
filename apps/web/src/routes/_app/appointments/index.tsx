import { createFileRoute } from '@tanstack/react-router'
import { AppointmentsPage } from '@/features/appointments/components/appointments-page'
import { validateAppointmentSearch } from '@/features/appointments/search'

export const Route = createFileRoute('/_app/appointments/')({
  validateSearch: validateAppointmentSearch,
  staticData: { crumb: 'Citas' },
  head: () => ({ meta: [{ title: 'Citas · Bizzgrowth ARM' }] }),
  component: AppointmentsPage,
})
