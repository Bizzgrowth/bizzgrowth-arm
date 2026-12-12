import { createFileRoute } from '@tanstack/react-router'
import { EditAppointmentPage } from '@/features/appointments/components/appointment-form-pages'
import { requirePermission } from '@/features/auth/guards'

export const Route = createFileRoute('/_app/appointments/$id/edit')({
  staticData: { crumb: 'Editar', parent: '/appointments' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'appointments:write'),
  head: () => ({ meta: [{ title: 'Editar cita · Bizzgrowth ARM' }] }),
  component: EditAppointmentPage,
})
