import { PORTAL_HIGHLIGHTS_SIZE, type PortalTenant, SAVED_MAX } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, json, pub } from '../shared-b'
import { properties, TENANTS } from './catalog-data'
import { searchCatalog, toListItem } from './search'

/*
 * Portal público de demostración (`/public/portal/*`): sin él, con `VITE_USE_MOCKS=true`
 * el inicio pedía los datos a la API real. Todas las propiedades son de la inmobiliaria `demo`.
 */

/** Inmobiliaria de cada inmueble en el portal (las de `TENANTS`; sin `?tenant`, la demo). */
export const portalTenant = (slug: string): PortalTenant | null => {
  const t = TENANTS[slug]
  return t
    ? {
        name: t.name,
        slug: t.slug,
        logoUrl: t.logoUrl,
        contactPhone: t.contactPhone,
        contactChannel: t.contactChannel,
        showPrices: true,
        whatsappMessage: null,
      }
    : null
}

/**
 * `?tenant=` de una inmobiliaria del mock → sus inmuebles (los mismos datos con su nombre); otra →
 * listado vacío (como una inmobiliaria sin catálogo). Las fichas enlazadas existen en el mock del
 * catálogo para cualquiera de esos slugs (`/public/catalog/:slug/properties/:id`).
 */
const scoped = (url: URL) => {
  const tenant = portalTenant(url.searchParams.get('tenant') ?? 'demo')
  return { tenant, list: tenant ? properties : [] }
}

export const portalHandlers: HttpHandler[] = [
  http.get(pub('/portal/properties'), async ({ request }) => {
    await delay(300)
    const url = new URL(request.url)
    const { tenant, list } = scoped(url)
    return json(searchCatalog(list, url, (item) => ({ ...item, tenant })))
  }),

  http.get(pub('/portal/highlights'), async ({ request }) => {
    await delay(250)
    const { tenant, list } = scoped(new URL(request.url))
    if (!tenant) return apiError(404, 'NOT_FOUND', 'Catálogo no encontrado')
    const withTenant = <T extends object>(item: T) => ({ ...item, tenant })
    const byCity = new Map<string, { count: number; cover: string | null }>()
    for (const p of list) {
      const entry = byCity.get(p.city) ?? { count: 0, cover: p.images[0] ?? null }
      entry.count += 1
      byCity.set(p.city, entry)
    }
    const recent = [...list]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, PORTAL_HIGHLIGHTS_SIZE)
    return json({
      totals: {
        all: list.length,
        sale: list.filter((p) => p.operationType === 'sale').length,
        rent: list.filter((p) => p.operationType === 'rent').length,
      },
      cities: [...byCity.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .map(([city, { count, cover }]) => ({ city, count, cover, coverVariants: [] })),
      featured: list
        .filter((p) => p.isFeatured)
        .slice(0, PORTAL_HIGHLIGHTS_SIZE)
        .map((p) => withTenant(toListItem(p))),
      recent: recent.map((p) => withTenant(toListItem(p))),
    })
  }),

  // "Guardados": solo los ids que existen en el mock (los demás "ya no están disponibles").
  http.get(pub('/portal/saved'), async ({ request }) => {
    await delay(200)
    const raw = new URL(request.url).searchParams.get('ids') ?? ''
    const ids = raw
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean)
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    if (ids.length === 0 || ids.length > SAVED_MAX || !ids.every((id) => uuid.test(id))) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    }
    const tenant = portalTenant('demo')
    if (!tenant) return json({ items: [] })
    const wanted = new Set(ids)
    return json({
      items: properties.filter((p) => wanted.has(p.id)).map((p) => ({ ...toListItem(p), tenant })),
    })
  }),
]
