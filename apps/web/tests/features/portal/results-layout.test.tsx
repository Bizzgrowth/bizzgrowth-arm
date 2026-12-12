import {
  PORTAL_PAGE_SIZE as CONTRACT_PAGE_SIZE,
  type PortalPropertyPage,
} from '@inmobiliaria/contracts'
import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PORTAL_PAGE_SIZE, portalPropertiesQuery } from '@/features/portal/api'
import { pageItems } from '@/features/portal/portal-pagination'
import { PortalResults } from '@/features/portal/portal-results'
import { rangeLabel } from '@/features/portal/portal-toolbar'
import { declutter } from '@/features/portal/results-map/declutter'
import { pinPrice } from '@/features/portal/results-map/pin-price'
import {
  type CatalogSearch,
  catalogQueryString,
  mergeCatalogSearch,
  validateCatalogSearch,
} from '@/features/public-catalog/search'
import { portalItem } from '../../support/portal-item'
import { createTestQueryClient, renderWithRouter } from '../../support/utils'

/*
 * Portal ordenado — filtros, orden, vista y página en la URL; columna de filtros fija,
 * barra con conteo, paginación numerada, panel inferior en el celular y volver a la tarjeta.
 */

const facets = {
  cities: ['Medellín', 'Envigado'],
  zones: ['Laureles'],
  strata: [3, 4, 5],
  amenities: [],
  propertyTypes: ['apartment', 'house'] as PortalPropertyPage['facets']['propertyTypes'],
}

function pageOf(total: number, page = 1): PortalPropertyPage {
  const count = Math.max(0, Math.min(PORTAL_PAGE_SIZE, total - (page - 1) * PORTAL_PAGE_SIZE))
  return {
    items: Array.from({ length: count }, (_, i) =>
      portalItem({
        id: `7a3e5c1d-2b4f-4e6a-8c9d-${String(i + 1).padStart(12, '0')}`,
        title: `Apartamento ${i + 1}`,
      }),
    ),
    total,
    page,
    pageSize: PORTAL_PAGE_SIZE,
    totalPages: Math.ceil(total / PORTAL_PAGE_SIZE),
    facets,
  }
}

async function renderResults(search: CatalogSearch, data = pageOf(30, search.page ?? 1)) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(portalPropertiesQuery(search).queryKey, data)
  const onSearchChange = vi.fn()
  const utils = await renderWithRouter(
    <PortalResults search={search} onSearchChange={onSearchChange} title="Todos los inmuebles" />,
    { queryClient },
  )
  await screen.findByRole('heading', { level: 3, name: /Apartamento 1$/ })
  return { ...utils, onSearchChange }
}

/** Simula un celular (< 1024 px): `useWide()` lee `matchMedia`. */
function asPhone() {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  )
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  sessionStorage.clear()
})

describe('URL del listado', () => {
  it('página y vista Mapa en la URL; la página 1 y la vista por defecto no se escriben', () => {
    expect(validateCatalogSearch({ page: '3', view: 'map' })).toEqual({ page: 3, view: 'map' })
    expect(validateCatalogSearch({ page: '1', view: 'cards' })).toEqual({})
    expect(validateCatalogSearch({ page: '0' })).toEqual({})
    expect(validateCatalogSearch({ page: '5000' })).toEqual({})
  })

  it('un filtro o el orden vuelven a la página 1; la vista conserva la página', () => {
    const prev: CatalogSearch = { city: 'Medellín', page: 3, view: 'map' }
    expect(mergeCatalogSearch(prev, { bedroomsMin: 2 })).toEqual({
      city: 'Medellín',
      bedroomsMin: 2,
      view: 'map',
    })
    expect(mergeCatalogSearch(prev, { sort: 'price_asc' })).not.toHaveProperty('page')
    expect(mergeCatalogSearch(prev, { view: 'list' })).toEqual({
      city: 'Medellín',
      page: 3,
      view: 'list',
    })
    expect(mergeCatalogSearch(prev, { page: 4 })).toMatchObject({ page: 4 })
  })

  it('la búsqueda se comparte tal cual (orden estable de claves)', () => {
    expect(catalogQueryString({ city: 'Medellín', sort: 'recent', view: 'map', page: 2 })).toBe(
      '?city=Medell%C3%ADn&sort=recent&view=map&page=2',
    )
  })
})

describe('conteo y paginación', () => {
  it('rango visible y páginas con huecos', () => {
    expect(rangeLabel(1, 24, 57)).toBe('Mostrando 1–24 de 57 inmuebles')
    expect(rangeLabel(3, 24, 57)).toBe('Mostrando 49–57 de 57 inmuebles')
    expect(rangeLabel(1, 24, 1)).toBe('Mostrando 1 inmueble')
    expect(rangeLabel(1, 24, 0)).toBe('Sin resultados')
    expect(pageItems(1, 1)).toEqual([1])
    expect(pageItems(5, 12)).toEqual([1, 'gap', 4, 5, 6, 'gap', 12])
    expect(pageItems(3, 12)).toEqual([1, 2, 3, 4, 'gap', 12])
    expect(pageItems(2, 3)).toEqual([1, 2, 3])
  })

  it('el tamaño de página de la web es el del contrato (lo incrusta la API en /p/:slug)', () => {
    expect(PORTAL_PAGE_SIZE).toBe(CONTRACT_PAGE_SIZE)
  })

  it('barra con el conteo, enlaces reales ?page=N y cambio de página sin recargar', async () => {
    const { onSearchChange } = await renderResults({ city: 'Medellín' })
    expect(screen.getByRole('heading', { level: 2, name: '30 inmuebles en Medellín' })).toBeTruthy()
    expect(screen.getByText('Mostrando 1–24 de 30 inmuebles')).toBeTruthy()
    const nav = screen.getByRole('navigation', { name: 'Páginas de resultados' })
    expect(within(nav).getByRole('link', { name: 'Página 1' }).getAttribute('aria-current')).toBe(
      'page',
    )
    const next = within(nav).getByRole('link', { name: 'Página 2' })
    expect(next.getAttribute('href')).toBe('/?city=Medell%C3%ADn&page=2')
    fireEvent.click(next)
    expect(onSearchChange).toHaveBeenCalledWith({ page: 2 })
    // Al cambiar de página se vuelve al inicio del listado.
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it('una sola página: sin paginación', async () => {
    await renderResults({}, pageOf(5))
    expect(screen.queryByRole('navigation', { name: 'Páginas de resultados' })).toBeNull()
  })
})

describe('SEO de la paginación', () => {
  afterEach(() => {
    for (const l of document.head.querySelectorAll('link')) l.remove()
  })

  it('cada página indexable: canonical con ?page=N y rel prev/next', async () => {
    const canonical = document.createElement('link')
    canonical.rel = 'canonical'
    canonical.href = 'https://portal.test/'
    document.head.append(canonical)
    await renderResults({ page: 2 }, { ...pageOf(60, 2) })
    expect(canonical.href).toBe('https://portal.test/?page=2')
    const prev = document.head.querySelector<HTMLLinkElement>('link[rel="prev"]')
    const next = document.head.querySelector<HTMLLinkElement>('link[rel="next"]')
    expect(prev?.href).toBe('https://portal.test/')
    expect(next?.href).toBe('https://portal.test/?page=3')
  })

  it('con filtros: canonical del listado completo y sin prev/next', async () => {
    const canonical = document.createElement('link')
    canonical.rel = 'canonical'
    canonical.href = 'https://portal.test/'
    document.head.append(canonical)
    await renderResults({ city: 'Medellín', page: 2 }, pageOf(60, 2))
    expect(canonical.href).toBe('https://portal.test/')
    expect(document.head.querySelector('link[rel="prev"]')).toBeNull()
  })
})

describe('escritorio: columna de filtros fija y vistas', () => {
  it('la columna de filtros aplica al momento y «Limpiar» quita todo', async () => {
    const { onSearchChange } = await renderResults({ operationType: 'sale' })
    const aside = screen.getByRole('complementary', { name: /Filtros/ })
    fireEvent.click(within(aside).getByRole('button', { name: 'Casa' }))
    expect(onSearchChange).toHaveBeenCalledWith({ propertyType: 'house' })
    const beds = within(aside).getByRole('group', { name: 'Habitaciones' })
    fireEvent.click(within(beds).getByRole('button', { name: '3+' }))
    expect(onSearchChange).toHaveBeenCalledWith({ bedroomsMin: 3 })
    fireEvent.click(within(aside).getByRole('button', { name: 'Limpiar' }))
    expect(onSearchChange).toHaveBeenCalledWith(null)
    // Con la columna a la vista, el botón «Filtros» de la barra es solo para el celular.
    expect(screen.getByRole('button', { name: 'Filtros (1 activos)' }).className).toContain(
      'lg:hidden',
    )
  })

  it('Cuadrícula · Lista · Mapa; el mapa reemplaza la columna de filtros', async () => {
    const { onSearchChange } = await renderResults({})
    const views = screen.getByRole('group', { name: 'Vista de resultados' })
    fireEvent.click(within(views).getByRole('button', { name: /Mapa/ }))
    expect(onSearchChange).toHaveBeenCalledWith({ view: 'map' })
    fireEvent.click(within(views).getByRole('button', { name: /Lista/ }))
    expect(onSearchChange).toHaveBeenCalledWith({ view: 'list' })
  })

  it('vista Mapa: la columna de filtros sigue, mapa al lado y la tarjeta se resalta con su marcador', async () => {
    await renderResults({ view: 'map' })
    expect(screen.getByRole('region', { name: 'Mapa de resultados' })).toBeTruthy()
    // En escritorio los filtros nunca van en un panel que se abre: la columna sigue a la vista.
    expect(screen.getByRole('complementary', { name: /Filtros/ })).toBeTruthy()
    const card = screen
      .getByRole('heading', { level: 3, name: /Apartamento 2$/ })
      .closest('[data-card-id]') as HTMLElement
    fireEvent.pointerEnter(card)
    expect(card.className).toContain('ring-2')
    fireEvent.pointerLeave(card)
    expect(card.className).not.toContain('ring-2')
  })

  it('orden: las opciones de la API con su texto', async () => {
    const { onSearchChange } = await renderResults({})
    const trigger = screen.getByRole('combobox', { name: /Ordenar por: Destacados primero/ })
    fireEvent.keyDown(trigger, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name: 'Precio: menor a mayor' }))
    expect(onSearchChange).toHaveBeenCalledWith({ sort: 'price_asc' })
  })
})

describe('celular', () => {
  it('«Filtros (N)» abre el panel inferior con los mismos filtros y «Ver N inmuebles»', async () => {
    asPhone()
    const { onSearchChange } = await renderResults({ city: 'Medellín' })
    // Sin la columna fija (no se pinta en el celular).
    expect(screen.queryByRole('complementary', { name: /Filtros/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Filtros (1 activos)' }))
    const sheet = await screen.findByRole('dialog', { name: 'Filtros' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Arrendar' }))
    expect(onSearchChange).toHaveBeenCalledWith({ operationType: 'rent' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Ver 30 inmuebles' }))
    expect(screen.queryByRole('dialog', { name: 'Filtros' })).toBeNull()
  })

  it('buscar desde la barra fija y «Mapa / Lista» flotante', async () => {
    asPhone()
    const { onSearchChange } = await renderResults({})
    const box = screen.getByRole('searchbox', { name: 'Buscar por barrio, ciudad o palabra clave' })
    fireEvent.change(box, { target: { value: 'Laureles' } })
    fireEvent.submit(box)
    expect(onSearchChange).toHaveBeenCalledWith({ q: 'Laureles' })
    fireEvent.click(screen.getByRole('button', { name: 'Mapa' }))
    expect(onSearchChange).toHaveBeenCalledWith({ view: 'map' })
  })
})

describe('volver de una ficha', () => {
  it('guarda la tarjeta abierta y, al volver atrás a la misma URL, la deja donde estaba', async () => {
    const first = await renderResults({})
    const link = screen.getByRole('link', { name: /Apartamento 3$/ })
    link.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(link)
    const saved = JSON.parse(sessionStorage.getItem('inmo-listing-scroll') ?? '{}')
    expect(saved).toMatchObject({ url: '/', id: '7a3e5c1d-2b4f-4e6a-8c9d-000000000003' })
    first.unmount()

    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { type: 'back_forward' } as unknown as PerformanceEntry,
    ])
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
    await renderResults({})
    // La tarjeta vuelve a su sitio (en jsdom todas las cajas miden 0: misma posición = 0).
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(document.activeElement?.textContent).toContain('Apartamento 3')
    expect(sessionStorage.getItem('inmo-listing-scroll')).toBeNull()
  })

  it('navegación normal (no «atrás»): no mueve la página', async () => {
    sessionStorage.setItem(
      'inmo-listing-scroll',
      JSON.stringify({ url: '/', id: null, top: 0, y: 900 }),
    )
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
    await renderResults({})
    // (El router de prueba sí lleva la página arriba al montar: lo que no debe pasar es volver a 900.)
    expect(scrollTo).not.toHaveBeenCalledWith({ top: 900 })
    expect(sessionStorage.getItem('inmo-listing-scroll')).not.toBeNull()
  })
})

describe('marcadores del mapa', () => {
  it('precio corto, canon por mes y «Consultar» si la inmobiliaria oculta precios', () => {
    expect(pinPrice(portalItem({ price: 450_000_000 }))).toBe('$450 M')
    expect(
      pinPrice(
        portalItem({
          operationType: 'rent',
          isForSale: false,
          isForRent: true,
          rentPrice: 3_500_000,
        }),
      ),
    ).toBe('$3,5 M/mes')
    const hidden = portalItem()
    expect(pinPrice({ ...hidden, tenant: { ...hidden.tenant, showPrices: false } })).toBe(
      'Consultar',
    )
  })
})

describe('marcadores que se tapan', () => {
  it('el primero muestra su precio; el que lo pisaría queda como punto; los lejanos, completos', () => {
    const marker = (x: number) => {
      const el = document.createElement('button')
      el.dataset.w = '80'
      return { getElement: () => el, getLngLat: () => ({ x }) }
    }
    const markers = [marker(100), marker(130), marker(400)]
    const map = { project: (p: { x: number }) => ({ x: p.x, y: 200 }) }
    const dots = declutter(
      map as unknown as Parameters<typeof declutter>[0],
      markers as unknown as Parameters<typeof declutter>[1],
    )
    expect(dots).toBe(1)
    expect(markers.map((m) => m.getElement().classList.contains('is-dot'))).toEqual([
      false,
      true,
      false,
    ])
  })
})
