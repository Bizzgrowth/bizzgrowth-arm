import { PropertyDetailPage } from '@/features/public-catalog/property-detail-page'

/** `/p/:slug/propiedades/:id` en la entrada pública. */
export default function PropertyPage({ slug, id }: { slug: string; id: string }) {
  return <PropertyDetailPage slug={slug} id={id} />
}
