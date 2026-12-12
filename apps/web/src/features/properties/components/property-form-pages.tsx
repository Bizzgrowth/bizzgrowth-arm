import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { House } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { SkeletonSwap } from '@/motion/skeleton-swap'
import { propertyDetailQuery } from '../queries'
import { PropertyForm } from './property-form'

export function NewPropertyPage() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Nueva propiedad"
        description="Registra un inmueble y publícalo en tu catálogo."
      />
      <PropertyForm />
    </div>
  )
}

const editRoute = getRouteApi('/_app/properties/$id/edit')

export function EditPropertyPage() {
  const { id } = editRoute.useParams()
  const query = useQuery(propertyDetailQuery(id))

  if (query.isError) {
    return (
      <EmptyState
        icon={House}
        title="No pudimos cargar la propiedad"
        description={query.error.message}
        actions={
          <Button variant="outline" asChild>
            <Link to="/properties">Volver a propiedades</Link>
          </Button>
        }
      />
    )
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Editar propiedad"
        description={
          query.data ? `${query.data.propertyCode ?? ''} · ${query.data.title}` : 'Cargando…'
        }
      />
      <SkeletonSwap
        loading={!query.data}
        skeleton={
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]" aria-hidden="true">
            <div className="grid gap-6">
              <Skeleton className="h-20 rounded-2xl" />
              <Skeleton className="h-80 rounded-2xl" />
              <Skeleton className="h-64 rounded-2xl" />
            </div>
            <Skeleton className="hidden h-40 rounded-2xl xl:block" />
          </div>
        }
      >
        {query.data && <PropertyForm key={query.data.id} property={query.data} />}
      </SkeletonSwap>
    </div>
  )
}
