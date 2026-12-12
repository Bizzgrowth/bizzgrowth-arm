import { createFileRoute } from '@tanstack/react-router'
import { RequestsPage } from '@/features/platform/components/requests-page'
import { validateRequestSearch } from '@/features/platform/search'

export const Route = createFileRoute('/_app/plataforma/solicitudes')({
  staticData: { crumb: 'Solicitudes', section: 'Plataforma' },
  validateSearch: validateRequestSearch,
  head: () => ({ meta: [{ title: 'Solicitudes · Consola de plataforma' }] }),
  component: RequestsPage,
})
