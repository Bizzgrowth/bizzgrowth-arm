import { PUBLIC_SIMILAR_LIMIT, type PublicProperty } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, json, pub } from '../shared-b'
import { properties, TENANTS } from './catalog-data'
import { portalTenant } from './portal'
import { toListItem } from './search'

/*
 * "Inmuebles similares" de demostración: mismo criterio que la API (operación, tipo,
 * ciudad, zona, precio ±30 %, habitaciones ±1) sobre los inmuebles del mock, sin el propio.
 */

const offers = (p: PublicProperty) => ({
  sale: p.isForSale || p.operationType === 'sale',
  rent: p.isForRent || p.operationType === 'rent',
})

const basis = (p: PublicProperty, rentOnly: boolean) =>
  (rentOnly ? (p.rentPrice ?? p.price) : p.price) ?? 0

function score(ref: PublicProperty, c: PublicProperty) {
  const r = offers(ref)
  const o = offers(c)
  const rentOnly = !r.sale
  const price = basis(ref, rentOnly)
  const sameCity = ref.city === c.city
  return (
    ((r.sale && o.sale) || (r.rent && o.rent) ? 32 : 0) +
    (ref.propertyType === c.propertyType ? 16 : 0) +
    (sameCity ? 8 : 0) +
    (sameCity && ref.zone && ref.zone === c.zone ? 4 : 0) +
    (price > 0 && Math.abs(basis(c, rentOnly) - price) <= price * 0.3 ? 2 : 0) +
    (ref.bedrooms !== null && c.bedrooms !== null && Math.abs(c.bedrooms - ref.bedrooms) <= 1
      ? 1
      : 0)
  )
}

export const similarHandlers: HttpHandler[] = [
  http.get(pub('/catalog/:slug/properties/:id/similar'), async ({ params }) => {
    await delay(300)
    const slug = String(params.slug)
    const tenant = TENANTS[slug] ? portalTenant(slug) : null
    const ref = tenant ? properties.find((p) => p.id === params.id) : undefined
    if (!tenant || !ref) return apiError(404, 'NOT_FOUND', 'Propiedad no encontrada')
    const items = properties
      .filter((p) => p.id !== ref.id)
      .map((p) => ({ p, s: score(ref, p) }))
      .sort((a, b) => b.s - a.s || b.p.updatedAt.localeCompare(a.p.updatedAt))
      .slice(0, PUBLIC_SIMILAR_LIMIT)
      .map(({ p }) => ({ ...toListItem(p), tenant }))
    return json({ items })
  }),
]
