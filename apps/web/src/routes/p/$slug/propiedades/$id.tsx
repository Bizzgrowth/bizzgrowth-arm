import { createFileRoute } from '@tanstack/react-router'
import { PropertyDetailPage } from '@/features/public-catalog/property-detail-page'

export const Route = createFileRoute('/p/$slug/propiedades/$id')({
  component: PublicPropertyRoute,
})

function PublicPropertyRoute() {
  const { slug, id } = Route.useParams()
  return <PropertyDetailPage slug={slug} id={id} />
}
