import { createFileRoute } from '@tanstack/react-router'
import { requirePermission } from '@/features/auth/guards'
import { NewPropertyPage } from '@/features/properties/components/property-form-pages'

export const Route = createFileRoute('/_app/properties/new')({
  staticData: { crumb: 'Nueva', parent: '/properties' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'properties:write'),
  head: () => ({ meta: [{ title: 'Nueva propiedad · Bizzgrowth ARM' }] }),
  component: NewPropertyPage,
})
