import type { PublicTenant } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, MapPin, Search } from 'lucide-react'
import { m, useReducedMotion } from 'motion/react'
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { staggerContainer, staggerItem } from '@/motion/presets'
import { takePrepaintedInput, wasPrepainted } from '@/public-app/prepaint'
import { publicFeaturedQuery } from './api'
import { CollageShell, FeaturedCollage } from './featured-collage'
import { useWide } from './use-wide'

export const DEFAULT_HEADLINE = 'Encuentra tu próximo hogar, sin vueltas.'
export const DEFAULT_DESCRIPTION =
  'Inmuebles en venta y arriendo con fotos, ubicación y todos sus detalles. Pregunta por el que te guste o solicita una visita.'

/** Clave del buscador en el esqueleto (lo escrito antes de pintar React se conserva). */
const PREPAINT_KEY = 'catalog-q'

/**
 * Hero del catálogo: titular, búsqueda funcional y collage de destacadas (lg+).
 * `shell` (solo en el build): esqueleto con huecos `data-ssr-text` que la API completa
 * con los textos de la inmobiliaria (primera pintura sin JS); luego React lo reemplaza sin
 * animación de entrada (el texto ya estaba a la vista).
 */
export function CatalogHero({
  slug,
  tenant,
  query,
  onSearch,
  shell = false,
}: {
  slug: string
  tenant: PublicTenant
  query: string | undefined
  onSearch: (q: string | undefined) => void
  shell?: boolean
}) {
  const reduce = useReducedMotion()
  const [value, setValue] = useState(query ?? '')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => setValue(query ?? ''), [query])
  // Lo escrito en el esqueleto antes de que React lo reemplazara (y el foco) no se pierde.
  useLayoutEffect(() => {
    const pre = takePrepaintedInput(PREPAINT_KEY)
    if (!pre) return
    if (pre.value) setValue(pre.value)
    if (pre.focused) inputRef.current?.focus()
  }, [])
  // El collage solo se ve desde `lg`: en móvil/tableta ni se pinta ni se piden datos.
  const wide = useWide()
  const featured = useQuery({ ...publicFeaturedQuery(slug), enabled: !shell && wide })
  const ps = tenant.publicSettings
  // Sin animación de entrada en el esqueleto ni cuando la página llegó ya pintada.
  const initial = shell || wasPrepainted() ? false : 'hidden'

  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSearch(value.trim() || undefined)
    document
      .getElementById('propiedades')
      ?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }

  return (
    <section className="relative isolate overflow-hidden bg-[oklch(0.2_0.045_262)] text-white">
      {/* Parallax del fondo con una animación ligada al scroll (CSS, compositor: `useScroll`
          medía el documento al montar y forzaba un reflow de ~100 ms en móviles). */}
      <div aria-hidden="true" className="hero-parallax absolute inset-0 -z-10">
        <div className="absolute -top-24 right-[-10%] size-[34rem] rounded-full bg-[oklch(0.55_0.17_262/0.5)] blur-3xl" />
        <div className="absolute bottom-[-30%] left-[-10%] size-[30rem] rounded-full bg-[oklch(0.75_0.13_78/0.25)] blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,oklch(1_0_0/0.07)_1px,transparent_0)] [background-size:28px_28px]" />
      </div>
      <div className="mx-auto grid w-full max-w-[100rem] items-center gap-10 px-4 pt-16 pb-20 sm:px-6 lg:grid-cols-[1.15fr_1fr] lg:px-10 lg:pt-24 lg:pb-28">
        <m.div
          variants={staggerContainer(0.1, 0.05)}
          initial={initial}
          animate="visible"
          className="grid gap-7"
        >
          <m.div variants={staggerItem} className="flex flex-wrap gap-2">
            <Badge className="border-white/15 bg-white/10 text-white">
              <BadgeCheck />
              {shell ? <span data-ssr-text="tenant-name" /> : tenant.name}
            </Badge>
            {shell ? (
              <Badge data-ssr-optional="city" className="border-white/15 bg-white/10 text-white">
                <MapPin />
                <span data-ssr-text="city" />
              </Badge>
            ) : (
              ps.city && (
                <Badge className="border-white/15 bg-white/10 text-white">
                  <MapPin />
                  {ps.city}
                </Badge>
              )
            )}
          </m.div>
          <m.h1
            variants={staggerItem}
            className="max-w-3xl text-balance font-medium font-serif text-[2.6rem] leading-[1.02] tracking-[-0.02em] sm:text-6xl lg:text-7xl"
          >
            {shell ? (
              <span data-ssr-text="headline">{DEFAULT_HEADLINE}</span>
            ) : (
              (ps.headline ?? DEFAULT_HEADLINE)
            )}
          </m.h1>
          <m.p variants={staggerItem} className="max-w-xl text-lg text-white/75">
            {shell ? (
              <span data-ssr-text="description">{DEFAULT_DESCRIPTION}</span>
            ) : (
              (ps.description ?? DEFAULT_DESCRIPTION)
            )}
          </m.p>
          <m.form
            variants={staggerItem}
            onSubmit={submit}
            className="flex w-full max-w-2xl flex-col gap-2 rounded-2xl bg-white p-2 shadow-2xl ring-1 ring-black/5 sm:flex-row dark:bg-card"
            role="search"
            aria-label="Buscar inmuebles"
          >
            <Input
              ref={inputRef}
              type="search"
              name="q"
              data-prepaint={PREPAINT_KEY}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Barrio, ciudad o código del inmueble"
              aria-label="Barrio, ciudad o código del inmueble"
              leading={<MapPin />}
              className="h-11 border-0 bg-transparent text-foreground shadow-none focus-visible:ring-0"
            />
            <Button type="submit" size="lg" className="sm:px-7">
              <Search />
              Buscar
            </Button>
          </m.form>
        </m.div>
        <div className="relative hidden lg:block">
          {!wide ? null : shell ? (
            <CollageShell />
          ) : featured.isPending ? (
            <div className="relative mx-auto h-[26rem] w-[19rem]">
              <Skeleton className="absolute inset-0 rotate-[-3deg] rounded-3xl bg-white/10" />
            </div>
          ) : (
            <FeaturedCollage slug={slug} items={featured.data ?? []} showPrices={ps.show_prices} />
          )}
        </div>
      </div>
    </section>
  )
}
