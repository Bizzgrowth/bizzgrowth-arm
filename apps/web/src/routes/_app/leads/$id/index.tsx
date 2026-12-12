import { createFileRoute } from '@tanstack/react-router'
import { LeadDetailPage } from '@/features/leads/components/lead-detail-page'

export const Route = createFileRoute('/_app/leads/$id/')({
  staticData: { crumb: 'Detalle', parent: '/leads' },
  head: () => ({ meta: [{ title: 'Detalle del lead · Bizzgrowth ARM' }] }),
  component: LeadDetailPage,
})
