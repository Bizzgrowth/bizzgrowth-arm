import { createFileRoute } from '@tanstack/react-router'
import { requirePermission } from '@/features/auth/guards'
import { NewLeadPage } from '@/features/leads/components/lead-form-page'

export const Route = createFileRoute('/_app/leads/new')({
  staticData: { crumb: 'Nuevo', parent: '/leads' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'leads:write'),
  head: () => ({ meta: [{ title: 'Nuevo lead · Bizzgrowth ARM' }] }),
  component: NewLeadPage,
})
