import type { PortalCity } from '@inmobiliaria/contracts'
import { MapPin, Search } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { CatalogOperation, CatalogSearch } from '@/features/public-catalog/search'
import { cn } from '@/lib/utils'

const HERO = '/img/portal/hero-bogota'
const WIDTHS = [640, 960, 1280, 1600] as const
const srcset = (ext: string) => WIDTHS.map((w) => `${HERO}-${w}.${ext} ${w}w`).join(', ')

/**
 * Foto de la portada (Wikimedia Commons, CC BY-SA 4.0): la licencia EXIGE el crédito visible con
 * enlace a la foto y a la licencia (detalles en `public/img/portal/CREDITOS.md`).
 */
const HERO_CREDIT = {
  author: 'Lauragabriela99',
  url: 'https://commons.wikimedia.org/wiki/File:Una_noche_en_Bogot%C3%A1.JPG',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/deed.es',
} as const
const CREDIT_LINK =
  'rounded-sm underline decoration-white/30 underline-offset-2 outline-none transition-colors hover:text-white hover:decoration-white/70 focus-visible:text-white focus-visible:ring-2 focus-visible:ring-white/70'

const OPERATIONS: { value: CatalogOperation | undefined; label: string }[] = [
  { value: undefined, label: 'Todo' },
  { value: 'sale', label: 'Comprar' },
  { value: 'rent', label: 'Arrendar' },
]

/** Id fijo (no `useId`): el buscador es una isla y su HTML debe ser idéntico en build y navegador. */
const SEARCH_INPUT_ID = 'portal-busqueda'

export function scrollToResults() {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  document
    .getElementById('propiedades')
    ?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}

const isOperation = (v: string | undefined): v is CatalogOperation => v === 'sale' || v === 'rent'

/**
 * Buscador del portal: la operación (Todo / Comprar / Arrendar, estado visible) es parte del
 * buscador y SOLO vive aquí (patrón Fincaraíz). Se aplica al pulsar Buscar junto con el texto.
 *
 * Funciona ANTES de hidratar: es un formulario GET normal (`/?q=…&operationType=…`) con
 * radios nativos para la operación. Al hidratar se ADOPTA lo que el usuario ya escribió o eligió
 * en el HTML pre-renderizado (React conserva el valor del DOM pero su estado empezaría vacío y el
 * siguiente render lo borraría).
 */
export function HeroSearch({
  search,
  onSearchChange,
}: {
  search: CatalogSearch
  onSearchChange: (patch: Partial<CatalogSearch>) => void
}) {
  const [text, setText] = useState(search.q ?? '')
  const [op, setOp] = useState(search.operationType)
  const formRef = useRef<HTMLFormElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Lo escrito antes de hidratar gana sobre el primer cambio de la URL (estado del build → URL).
  const adopted = useRef(false)
  const lastQ = useRef(search.q)
  const lastOp = useRef(search.operationType)

  useLayoutEffect(() => {
    const typed = inputRef.current?.value ?? ''
    if (typed) {
      adopted.current = true
      setText(typed)
    }
    const picked = formRef.current?.querySelector<HTMLInputElement>(
      'input[name="operationType"]:checked',
    )?.value
    if (picked !== undefined && (picked || undefined) !== lastOp.current) {
      adopted.current = true
      setOp(isOperation(picked) ? picked : undefined)
    }
    // Solo al montar (hidratar): después manda el estado de React.
  }, [])

  useEffect(() => {
    if (search.q === lastQ.current && search.operationType === lastOp.current) return
    lastQ.current = search.q
    lastOp.current = search.operationType
    if (adopted.current) {
      adopted.current = false
      return
    }
    setText(search.q ?? '')
    setOp(search.operationType)
  }, [search.q, search.operationType])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    adopted.current = false
    onSearchChange({ q: text.trim() || undefined, operationType: op })
    scrollToResults()
  }
  return (
    <search aria-label="Buscar inmuebles" className="block">
      <form
        ref={formRef}
        action="/"
        method="get"
        onSubmit={submit}
        className="grid gap-1 rounded-2xl bg-card p-2 text-card-foreground shadow-[0_30px_80px_-20px_rgb(0_0_0/0.55)] ring-1 ring-black/5 sm:p-2.5 dark:ring-white/10"
      >
        <fieldset className="flex gap-1 px-1.5 pt-0.5">
          <legend className="sr-only">¿Qué buscas?</legend>
          {OPERATIONS.map((o) => (
            <label
              key={o.label}
              className={cn(
                'relative flex h-10 cursor-pointer items-center px-3 font-medium text-[0.95rem] text-muted-foreground transition-colors hover:text-foreground',
                'has-focus-visible:rounded-md has-focus-visible:ring-[3px] has-focus-visible:ring-ring/30',
                'has-checked:font-semibold has-checked:text-foreground',
                "after:absolute after:inset-x-3 after:bottom-1 after:h-0.5 after:scale-x-0 after:rounded-full after:bg-foreground after:transition-transform after:duration-300 after:ease-(--ease-out-expo) after:content-[''] has-checked:after:scale-x-100",
              )}
            >
              <input
                type="radio"
                name="operationType"
                value={o.value ?? ''}
                checked={op === o.value}
                onChange={() => setOp(o.value)}
                className="sr-only"
              />
              {o.label}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor={SEARCH_INPUT_ID} className="sr-only">
            Ciudad, barrio o código del inmueble
          </label>
          <div className="relative min-w-0 flex-1">
            <MapPin
              className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              id={SEARCH_INPUT_ID}
              type="search"
              name="q"
              value={text}
              onChange={(e) => {
                adopted.current = false
                setText(e.target.value)
              }}
              placeholder="Ciudad, barrio o código"
              maxLength={100}
              autoComplete="off"
              className="h-12 w-full min-w-0 rounded-xl border border-input bg-background pr-3 pl-11 text-base outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25"
            />
          </div>
          <Button type="submit" className="h-12 rounded-xl px-7 text-base">
            <Search />
            Buscar
          </Button>
        </div>
      </form>
    </search>
  )
}

/**
 * Ciudades con su conteo real bajo el buscador (alto reservado: nada se mueve al llegar). * enlaces reales a la búsqueda por ciudad (`/?city=…`, la misma URL que la API publica como página
 * indexable): los buscadores los siguen; el clic filtra sin recargar, como antes.
 */
export function HeroCities({
  cities,
  onSearchChange,
}: {
  cities: readonly PortalCity[]
  onSearchChange: (patch: Partial<CatalogSearch>) => void
}) {
  return (
    <ul className="flex min-h-9 flex-wrap gap-2" aria-label="Ciudades">
      {cities.slice(0, 5).map((c) => (
        <li key={c.city} className="content-in">
          <a
            href={`/?${new URLSearchParams({ city: c.city })}`}
            onClick={(e) => {
              e.preventDefault()
              onSearchChange({ city: c.city, zone: undefined })
              scrollToResults()
            }}
            className="inline-flex h-9 items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3.5 text-sm text-white backdrop-blur-md outline-none transition-colors hover:bg-white/20 focus-visible:ring-[3px] focus-visible:ring-white/60"
          >
            {c.city}
            <span className="text-white/65 tabular-nums">{c.count}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}

/**
 * Hero a ancho completo: Bogotá de noche, Torre Colpatria (LCP:
 * `<picture>` AVIF/WebP con `srcset` y prioridad alta, ya en el HTML pre-renderizado), el
 * titular ES la pregunta del buscador; debajo, las ciudades con su conteo real (diferidas, con
 * alto reservado para no mover nada al llegar). `search` y `cities` son las partes interactivas
 * (islas en el HTML estático).
 */
export function PortalHero({
  search,
  cities,
  header,
}: {
  search: ReactNode
  cities: ReactNode
  header: ReactNode
}) {
  return (
    <section
      aria-labelledby="portal-titulo"
      className="relative isolate flex min-h-[36rem] flex-col overflow-hidden bg-[oklch(0.24_0.03_250)] text-white sm:min-h-[40rem] lg:min-h-[min(90svh,54rem)]"
    >
      <picture className="absolute inset-0 -z-20">
        <source type="image/avif" srcSet={srcset('avif')} sizes="100vw" />
        <img
          src={`${HERO}-1280.webp`}
          srcSet={srcset('webp')}
          sizes="100vw"
          width={1600}
          height={1245}
          alt=""
          fetchPriority="high"
          decoding="async"
          className="hero-photo size-full object-cover object-[38%_25%]"
        />
      </picture>
      {/* Velo para leer el texto: más denso abajo (buscador) y arriba (cabecera). */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,rgb(8_12_22/0.88)_0%,rgb(8_12_22/0.55)_38%,rgb(8_12_22/0.12)_70%,rgb(8_12_22/0.45)_100%)] lg:bg-[linear-gradient(to_top,rgb(8_12_22/0.85)_0%,rgb(8_12_22/0.35)_45%,rgb(8_12_22/0.05)_72%,rgb(8_12_22/0.4)_100%),linear-gradient(to_right,rgb(8_12_22/0.55),transparent_60%)]"
      />
      {header}
      <div className="mx-auto flex w-full max-w-[100rem] flex-1 flex-col justify-end px-4 pt-28 pb-10 sm:px-6 sm:pb-14 lg:px-10 lg:pb-20">
        <div className="hero-enter grid max-w-3xl gap-5 sm:gap-6">
          <h1
            id="portal-titulo"
            className="max-w-[12ch] font-medium font-serif text-[2.75rem] leading-[0.98] tracking-[-0.02em] [text-shadow:0_2px_24px_rgb(8_12_22/0.45)] sm:text-[4rem] lg:text-[5.5rem]"
          >
            ¿Dónde quieres vivir?
          </h1>
          {/* Texto fijo (llega en el HTML): nada cambia de alto al llegar los datos (CLS 0). */}
          {/* Sombra suave: en móvil y tableta la torre iluminada queda detrás del final de las líneas. */}
          <p className="max-w-xl text-base text-white/90 [text-shadow:0_1px_3px_rgb(8_12_22/0.8),0_0_18px_rgb(8_12_22/0.6)] sm:text-lg">
            Casas, apartamentos, oficinas, locales, bodegas y lotes en venta y arriendo. Encuentra
            el tuyo y pregunta por él en un clic.
          </p>
          {search}
          {cities}
        </div>
      </div>
      {/* Lugar y crédito de la foto (CC BY-SA 4.0: autor, enlace a la foto y a la licencia). */}
      <p className="absolute right-4 bottom-3 left-4 text-right text-[0.7rem] text-white/65 leading-5 sm:right-6 lg:right-10">
        Bogotá, Colombia
        <span aria-hidden="true"> · </span>
        <span className="sr-only">. </span>
        Foto:{' '}
        <a href={HERO_CREDIT.url} target="_blank" rel="noreferrer" className={CREDIT_LINK}>
          {HERO_CREDIT.author}
          <span className="sr-only"> (Wikimedia Commons, abre en otra pestaña)</span>
        </a>
        <span aria-hidden="true"> · </span>
        <a
          href={HERO_CREDIT.licenseUrl}
          target="_blank"
          rel="noreferrer license"
          title="Foto redimensionada; se distribuye bajo la misma licencia"
          className={CREDIT_LINK}
        >
          <span className="sr-only">Licencia </span>
          {HERO_CREDIT.license}
          <span className="sr-only"> (abre en otra pestaña)</span>
        </a>
      </p>
    </section>
  )
}
