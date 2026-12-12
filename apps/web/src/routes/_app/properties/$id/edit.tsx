import { createFileRoute } from '@tanstack/react-router'
import { requirePermission } from '@/features/auth/guards'
import { EditPropertyPage } from '@/features/properties/components/property-form-pages'

export const Route = createFileRoute('/_app/properties/$id/edit')({
  staticData: { crumb: 'Editar', parent: '/properties' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'properties:write'),
  head: () => ({ meta: [{ title: 'Editar propiedad · Bizzgrowth ARM' }] }),
  component: EditPropertyPage,
})
