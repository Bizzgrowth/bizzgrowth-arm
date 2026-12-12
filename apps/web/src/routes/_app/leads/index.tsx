import { createFileRoute } from '@tanstack/react-router'
import { LeadsPage } from '@/features/leads/components/leads-page'
import { validateLeadSearch } from '@/features/leads/search'

export const Route = createFileRoute('/_app/leads/')({
  validateSearch: validateLeadSearch,
  staticData: { crumb: 'Leads' },
  head: () => ({ meta: [{ title: 'Leads · Bizzgrowth ARM' }] }),
  component: LeadsPage,
})
