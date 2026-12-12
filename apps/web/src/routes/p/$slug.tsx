import { createFileRoute, Outlet } from '@tanstack/react-router'
import { PublicLayout } from '@/features/public/public-layout'
import { slugToTitle } from '@/lib/slug'

export const Route = createFileRoute('/p/$slug')({
  head: ({ params }) => ({ meta: [{ title: `${slugToTitle(params.slug)} · Bizzgrowth ARM` }] }),
  component: PublicCatalogLayout,
})

function PublicCatalogLayout() {
  const { slug } = Route.useParams()
  return (
    <PublicLayout slug={slug}>
      <Outlet />
    </PublicLayout>
  )
}
