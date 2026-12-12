import type { PublicTenant } from '@inmobiliaria/contracts'
import { CalendarCheck, LayoutList, MessageCircle } from 'lucide-react'
import { m } from 'motion/react'
import { PortalResults } from '@/features/portal/portal-results'
import { staggerItem } from '@/motion/presets'
import { Reveal, RevealGroup } from '@/motion/reveal'
import { CatalogHero } from './catalog-hero'
import type { CatalogSearch } from './search'

/*
 * Lo que la persona obtiene al buscar aquí: sin promesas que la plataforma no puede
 * cumplir por cada inmobiliaria (nada de "verificados", "al instante" ni plazos).
 */
const reasons = [
  {
    icon: MessageCircle,
    title: 'Atención directa',
    text: 'Pregunta por cualquier inmueble y te respondemos con todos los detalles.',
  },
  {
    icon: CalendarCheck,
    title: 'Visitas a tu medida',
    text: 'Elige el día y la franja que te sirven, y te confirmamos la visita.',
  },
  {
    icon: LayoutList,
    title: 'Toda la información',
    text: 'Fotos, precio, ubicación y ficha técnica de cada inmueble en un solo lugar.',
  },
]

/** Página principal del catálogo público (`/p/$slug`). Los filtros viven en la URL. */
export function CatalogPage({
  slug,
  tenant,
  search,
  onSearchChange,
}: {
  slug: string
  tenant: PublicTenant
  search: CatalogSearch
  onSearchChange: (patch: Partial<CatalogSearch> | null) => void
}) {
  return (
    <>
      <CatalogHero
        slug={slug}
        tenant={tenant}
        query={search.q}
        onSearch={(q) => onSearchChange({ q })}
      />

      {/* Mismo listado que el portal, con la inmobiliaria fijada. */}
      <PortalResults
        search={search}
        onSearchChange={onSearchChange}
        tenant={slug}
        title={`Inmuebles de ${tenant.name}`}
        stickyOffset="header"
      />
      <section className="border-t bg-muted/30">
        <div className="mx-auto w-full max-w-[100rem] px-4 py-16 sm:px-6 lg:px-10">
          <Reveal>
            <h2 className="mb-10 text-center font-medium font-serif text-3xl tracking-tight sm:text-4xl">
              ¿Por qué {tenant.name}?
            </h2>
          </Reveal>
          <RevealGroup className="grid gap-6 md:grid-cols-3">
            {reasons.map((r) => (
              <m.div
                key={r.title}
                variants={staggerItem}
                className="grid gap-3 rounded-2xl border bg-card p-6 shadow-sm"
              >
                <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <r.icon className="size-5" aria-hidden="true" />
                </span>
                <h3 className="font-semibold text-lg">{r.title}</h3>
                <p className="text-muted-foreground text-sm">{r.text}</p>
              </m.div>
            ))}
          </RevealGroup>
        </div>
      </section>
    </>
  )
}
