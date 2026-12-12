import type { PortalListItem } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { PortalCard } from '@/features/portal/portal-card'
import { cn } from '@/lib/utils'
import { useHydrated } from '@/public-app/use-hydrated'
import { savedPropertiesQuery } from './api'
import { publicToast } from './public-toast'
import { clearViewed, forgetViewed, restoreViewed, useViewedEntries } from './viewed-store'

/*
 * "Vistos recientemente" en la portada (patrón Fincaraíz/Airbnb): las fichas abiertas en
 * este navegador que SIGUEN publicadas (`GET /public/portal/saved`, mismos filtros que el portal);
 * las retiradas se omiten y se borran del historial. Sin historial no se pinta nada.
 * Carrusel con imán en todos los anchos (hasta 12): en móvil se desliza (tarjeta al 80 %); desde
 * 640 px, 2 → 3 → 4 por vista con flechas. Desde 640 px la foto de la tarjeta no se desliza
 * (`touch-auto`): en tabletas el gesto lateral es del carrusel.
 * En el HTML del build (isla `recently-viewed`, hidratación `visible`) solo hay un marcador de 1 px
 * fuera del flujo: no es contenido indexable, no ocupa sitio y la isla tiene algo que observar.
 */

const SHELL = 'mx-auto w-full max-w-[100rem] px-4 sm:px-6 lg:px-10'
const LIST =
  '-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto overscroll-x-contain px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:gap-6 sm:px-0 sm:scroll-px-0 [&::-webkit-scrollbar]:hidden'
const ITEM =
  'w-[80%] shrink-0 snap-start sm:w-[calc((100%-1.5rem)/2)] sm:touch-auto lg:w-[calc((100%-3rem)/3)] 2xl:w-[calc((100%-4.5rem)/4)]'
const ARROW =
  'grid size-10 place-items-center rounded-full border bg-card text-foreground shadow-xs outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/45 disabled:pointer-events-none disabled:opacity-40'

function useScrollEdges(ref: RefObject<HTMLUListElement | null>, count: number) {
  const [edges, setEdges] = useState({ start: true, end: true })
  useEffect(() => {
    const el = ref.current
    // Se recalcula al cambiar el número de tarjetas (borrar o deshacer cambia el ancho total).
    if (!el || count === 0) return
    const update = () =>
      setEdges({
        start: el.scrollLeft <= 4,
        end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4,
      })
    update()
    el.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      el.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [ref, count])
  return edges
}

function Row({ items }: { items: PortalListItem[] }) {
  const ref = useRef<HTMLUListElement>(null)
  const edges = useScrollEdges(ref, items.length)
  const move = (dir: 1 | -1) => {
    const el = ref.current
    if (!el) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollBy({ left: dir * el.clientWidth, behavior: reduce ? 'auto' : 'smooth' })
  }
  return (
    <>
      <div className="hidden items-center gap-2 sm:flex" data-viewed-arrows="">
        <button
          type="button"
          className={ARROW}
          onClick={() => move(-1)}
          disabled={edges.start}
          aria-label="Vistos anteriores"
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={ARROW}
          onClick={() => move(1)}
          disabled={edges.end}
          aria-label="Más vistos"
        >
          <ChevronRight className="size-5" aria-hidden="true" />
        </button>
      </div>
      <ul ref={ref} className={cn(LIST, 'col-span-full')} aria-label="Vistos recientemente">
        {items.map((p) => (
          <PortalCard key={p.id} property={p} inCarousel className={ITEM} />
        ))}
      </ul>
    </>
  )
}

export function RecentlyViewedSection() {
  const hydrated = useHydrated()
  const entries = useViewedEntries()
  const ids = useMemo(() => entries.map((e) => e.id), [entries])
  const query = useQuery({ ...savedPropertiesQuery(ids), enabled: hydrated && ids.length > 0 })
  const settled = query.isSuccess && !query.isPlaceholderData
  const live = useMemo(
    () => new Map((query.data?.items ?? []).map((p) => [p.id, p] as const)),
    [query.data],
  )

  // Los que la API ya no devuelve (vendidos, arrendados, inactivos…) salen del historial.
  useEffect(() => {
    if (!settled) return
    const gone = ids.filter((id) => !live.has(id))
    if (gone.length > 0) forgetViewed(gone)
  }, [settled, ids, live])

  if (!hydrated) {
    return <span aria-hidden="true" className="pointer-events-none absolute size-px" />
  }
  const items = entries.flatMap((e) => live.get(e.id) ?? [])
  if (items.length === 0) return null

  return (
    <section aria-labelledby="vistos" className={cn(SHELL, 'grid gap-6')}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-6 gap-y-6">
        <div className="grid gap-1">
          <h2
            id="vistos"
            className="font-medium font-serif text-3xl leading-tight tracking-tight sm:text-4xl"
          >
            Vistos recientemente
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 text-muted-foreground">
            <span>Retoma tu búsqueda donde la dejaste.</span>
            <button
              type="button"
              onClick={() => {
                const before = clearViewed()
                publicToast('Historial borrado', {
                  label: 'Deshacer',
                  onClick: () => restoreViewed(before),
                })
              }}
              className="-mx-1 h-10 rounded-lg px-1 text-sm underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
            >
              Borrar historial
            </button>
          </div>
        </div>
        <Row items={items} />
      </div>
    </section>
  )
}
