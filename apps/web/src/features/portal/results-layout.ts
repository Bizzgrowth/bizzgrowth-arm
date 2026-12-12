/*
 * Rejillas y posiciones fijas del listado del portal. Clases literales (Tailwind las ve al
 * escanear) en un solo lugar: la barra mide 65 px (12 + 40 + 12 + borde), la columna de filtros y
 * el mapa se fijan 23 px por debajo de ella y dejan 24 px abajo.
 */

export type StickyOffset = 'none' | 'header'

export const STICKY: Record<
  StickyOffset,
  { bar: string; aside: string; map: string; scrollMargin: string }
> = {
  // Portal (`/`): nada fijo encima de la barra.
  none: {
    bar: 'top-0',
    aside: 'lg:sticky lg:top-22 lg:max-h-[calc(100dvh-7rem)]',
    map: 'xl:sticky xl:top-22 xl:h-[calc(100dvh-7rem)]',
    scrollMargin: 'scroll-mt-0',
  },
  // Catálogo (`/p/:slug`): cabecera fija de 64 px.
  header: {
    bar: 'top-16',
    aside: 'lg:sticky lg:top-38 lg:max-h-[calc(100dvh-11rem)]',
    map: 'xl:sticky xl:top-38 xl:h-[calc(100dvh-11rem)]',
    scrollMargin: 'scroll-mt-16',
  },
}

export const RESULTS_LAYOUT = {
  /** Columna de filtros + resultados (las tres vistas). */
  body: 'grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start lg:gap-10 xl:grid-cols-[20rem_minmax(0,1fr)]',
  /**
   * Vista Mapa, junto a la columna de filtros: desde 1280, lista (3/5) + mapa fijo (2/5); la
   * columna del mapa se estira a lo alto de la lista para que el mapa se quede fijo.
   */
  split: 'grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]',
  /** Tarjetas junto a la columna de filtros: 1 → 2 (≥ 640) → 3 (≥ 1280). */
  grid: 'grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-10 sm:grid-cols-2 xl:grid-cols-3',
  /** Tarjetas junto al mapa: 1 → 2 (≥ 640). */
  mapGrid: 'grid grid-cols-[minmax(0,1fr)] content-start gap-x-5 gap-y-8 sm:grid-cols-2',
  /** Vista Lista: una fila por inmueble. */
  list: 'grid gap-3 lg:gap-4',
} as const
