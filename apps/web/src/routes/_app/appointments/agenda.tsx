import { createFileRoute } from '@tanstack/react-router'
import { AgendaPage } from '@/features/agenda/components/agenda-page'
import { requirePermission } from '@/features/auth/guards'

// Configuración de la agenda de visitas dentro de Citas (antes `/settings?tab=agenda`).
// `settings:read` como antes: solo lectura recibe el 404 genérico.
export const Route = createFileRoute('/_app/appointments/agenda')({
  staticData: { crumb: 'Agenda de visitas', parent: '/appointments' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'settings:read'),
  head: () => ({ meta: [{ title: 'Agenda de visitas · Bizzgrowth ARM' }] }),
  component: AgendaPage,
})
