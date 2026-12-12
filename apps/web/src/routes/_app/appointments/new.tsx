import { createFileRoute } from '@tanstack/react-router'
import { NewAppointmentPage } from '@/features/appointments/components/appointment-form-pages'
import { validateNewAppointmentSearch } from '@/features/appointments/search'
import { requirePermission } from '@/features/auth/guards'

export const Route = createFileRoute('/_app/appointments/new')({
  validateSearch: validateNewAppointmentSearch,
  staticData: { crumb: 'Nueva', parent: '/appointments' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'appointments:write'),
  head: () => ({ meta: [{ title: 'Nueva cita · Bizzgrowth ARM' }] }),
  component: NewAppointmentPage,
})
