import { ArrowLeft, Building2, Search, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

/** 404 del catálogo: inmobiliaria inexistente/desactivada o inmueble no disponible. */
export function CatalogNotFound({ kind, slug }: { kind: 'tenant' | 'property'; slug: string }) {
  if (kind === 'tenant') {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-6">
        <EmptyState
          titleAs="h1"
          icon={Building2}
          title="No encontramos esta página"
          description="Es posible que el enlace esté incompleto o que la inmobiliaria ya no publique aquí. Mira todos los inmuebles disponibles."
          actions={
            <Button asChild>
              <a href="/">
                <Search />
                Ver todos los inmuebles
              </a>
            </Button>
          }
        />
      </main>
    )
  }
  return (
    <div className="mx-auto max-w-3xl px-4 py-20">
      <EmptyState
        titleAs="h1"
        icon={SearchX}
        title="Este inmueble ya no está disponible"
        description="Es posible que ya se haya vendido o arrendado. Mira otras opciones de esta inmobiliaria."
        actions={
          <Button asChild>
            <a href={`/p/${encodeURIComponent(slug)}`}>
              <ArrowLeft />
              Ver más inmuebles
            </a>
          </Button>
        }
      />
    </div>
  )
}
