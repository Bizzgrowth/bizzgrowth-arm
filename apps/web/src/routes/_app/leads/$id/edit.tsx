import { createFileRoute } from '@tanstack/react-router'
import { requirePermission } from '@/features/auth/guards'
import { EditLeadPage } from '@/features/leads/components/lead-form-page'

export const Route = createFileRoute('/_app/leads/$id/edit')({
  staticData: { crumb: 'Editar', parent: '/leads' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'leads:write'),
  head: () => ({ meta: [{ title: 'Editar lead · Bizzgrowth ARM' }] }),
  component: EditLeadPage,
})
