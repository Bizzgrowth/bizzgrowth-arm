import { createFileRoute } from '@tanstack/react-router'
import { PropertyDetailPage } from '@/features/properties/components/property-detail-page'

export const Route = createFileRoute('/_app/properties/$id/')({
  staticData: { crumb: 'Detalle', parent: '/properties' },
  head: () => ({ meta: [{ title: 'Detalle de propiedad · Bizzgrowth ARM' }] }),
  component: PropertyDetailPage,
})
