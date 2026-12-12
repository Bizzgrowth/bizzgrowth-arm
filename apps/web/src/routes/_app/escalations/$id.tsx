import { createFileRoute } from '@tanstack/react-router'
import { EscalationDetailPage } from '@/features/escalations/escalation-detail-page'

export const Route = createFileRoute('/_app/escalations/$id')({
  staticData: { crumb: 'Detalle', parent: '/escalations' },
  head: () => ({ meta: [{ title: 'Detalle de escalación · Bizzgrowth ARM' }] }),
  component: EscalationDetailRoute,
})

function EscalationDetailRoute() {
  const { id } = Route.useParams()
  return <EscalationDetailPage id={id} />
}
