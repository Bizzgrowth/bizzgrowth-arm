import type { PortalListItem } from '@inmobiliaria/contracts'
import { defaultRangeExtractor, type Range, useWindowVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'
import { PortalCard } from './portal-card'

/*
 * Rejilla VIRTUALIZADA del portal (chunk diferido): con cientos de inmuebles cargados
 * ("Ver más inmuebles" una y otra vez) solo se pintan las filas cerca de la pantalla. Mismas
 * columnas y espacios que `PORTAL_GRID` / la vista Lista; la página sigue desplazándose con la
 * ventana (portal público). La fila con el foco se mantiene pintada aunque salga de la pantalla
 * (el foco no se pierde) y cada tarjeta anuncia su posición (`aria-posinset`/`aria-setsize`).
 */

type Breakpoints = readonly (readonly [string, number])[]

// Mismos cortes que Tailwind en `PORTAL_GRID` (sm 40rem, lg 64rem, 2xl 96rem) y en la Lista (xl).
const CARD_COLUMNS: Breakpoints = [
  ['(min-width: 96rem)', 4],
  ['(min-width: 64rem)', 3],
  ['(min-width: 40rem)', 2],
]
const ROW_COLUMNS: Breakpoints = [['(min-width: 80rem)', 2]]
const LIST_WIDE: Breakpoints = [['(min-width: 64rem)', 16]]

/** Primer valor cuya media query se cumple (o `fallback`), reactivo al cambiar el ancho. */
function useBreakpointValue(points: Breakpoints, fallback: number) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const lists = points.map(([q]) => window.matchMedia(q))
      for (const l of lists) l.addEventListener('change', onChange)
      return () => {
        for (const l of lists) l.removeEventListener('change', onChange)
      }
    },
    [points],
  )
  return useSyncExternalStore(
    subscribe,
    () => points.find(([q]) => window.matchMedia(q).matches)?.[1] ?? fallback,
    () => fallback,
  )
}

/** Rejilla de cada fila: columnas y separación horizontal iguales a la lista sin virtualizar. */
const ROW_GRID = {
  card: 'grid grid-cols-[minmax(0,1fr)] gap-x-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4',
  row: 'grid gap-3 lg:gap-4 xl:grid-cols-2',
}

export default function PortalVirtualGrid({
  items,
  layout,
  rowEstimate,
  className,
}: {
  items: PortalListItem[]
  layout: 'card' | 'row'
  /** Alto de una fila medido en la lista sin virtualizar (evita saltos al cambiar). */
  rowEstimate: number | null
  className?: string
}) {
  const list = layout === 'row'
  const columns = useBreakpointValue(list ? ROW_COLUMNS : CARD_COLUMNS, 1)
  const listGap = useBreakpointValue(LIST_WIDE, 12)
  const gap = list ? listGap : 40 // gap-y-10 de PORTAL_GRID
  const rowCount = Math.ceil(items.length / columns)

  const container = useRef<HTMLDivElement>(null)
  const [scrollMargin, setScrollMargin] = useState(0)
  // Distancia del inicio de la rejilla al inicio del documento (cambia si crece lo de arriba).
  useLayoutEffect(() => {
    const el = container.current
    if (!el) return
    const top = el.getBoundingClientRect().top + window.scrollY
    if (Math.abs(top - scrollMargin) > 1) setScrollMargin(top)
  })

  const focusedRow = useRef<number | null>(null)
  const rangeExtractor = useCallback((range: Range) => {
    const visible = defaultRangeExtractor(range)
    const focused = focusedRow.current
    if (focused === null || focused >= range.count || visible.includes(focused)) return visible
    return [...visible, focused].sort((a, b) => a - b)
  }, [])

  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => rowEstimate ?? (list ? 180 : 420),
    // La clave cambia con las columnas: al cambiar el ancho las filas se vuelven a medir.
    getItemKey: (i) => `${columns}-${i}`,
    overscan: 2,
    gap,
    scrollMargin,
    rangeExtractor,
  })

  return (
    // biome-ignore lint/a11y/useSemanticElements: las filas virtualizadas son `div` (un `ul` solo admite `li`)
    <div
      ref={container}
      role="list"
      className={cn('relative w-full', className)}
      style={{ height: virtualizer.getTotalSize() }}
      onFocus={(e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>('[data-index]')
        focusedRow.current = row ? Number(row.dataset.index) : null
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focusedRow.current = null
      }}
    >
      {virtualizer.getVirtualItems().map((row) => {
        const start = row.index * columns
        return (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            role="none"
            className={cn('absolute top-0 left-0 w-full', ROW_GRID[layout])}
            style={{ transform: `translateY(${row.start - scrollMargin}px)` }}
          >
            {items.slice(start, start + columns).map((p, k) => (
              <PortalCard
                key={p.id}
                as="div"
                property={p}
                layout={layout}
                posInSet={start + k + 1}
                setSize={items.length}
                className="reveal-rise"
              />
            ))}
          </div>
        )
      })}
    </div>
  )
}
