import type { PublicProperty } from '@inmobiliaria/contracts'
import { mockGalleryThumbs } from '../card-photos'

/*
 * Búsqueda del catálogo público de demostración: la comparten `/public/catalog/:slug/properties`
 * y el portal (`/public/portal/properties`). Filtra, ordena y pagina como la API.
 */

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const numParam = (url: URL, key: string) => {
  const v = url.searchParams.get(key)
  return v === null || v === '' ? undefined : Number(v)
}

/** Precio para filtrar/ordenar (los ocultos, `null`, como 0: solo son datos de prueba). */
const effectivePrice = (p: PublicProperty) =>
  (p.operationType === 'rent' ? (p.rentPrice ?? p.price) : p.price) ?? 0

const unique = <T>(list: T[]) => [...new Set(list)]

/** Área para filtrar/ordenar (construida si hay, si no la total). */
const area = (p: PublicProperty) => p.builtArea || p.totalArea || 0

/** Ítem de listado: sin descripción, dirección ni multimedia (igual que la API). */
export const toListItem = ({
  description: _d,
  videos: _v,
  media: _m,
  address: _a,
  ...rest
}: PublicProperty) => ({
  ...rest,
  coverThumbUrl: null,
  coverVariants: [],
  galleryThumbs: mockGalleryThumbs(rest.images),
})

type ListItem = ReturnType<typeof toListItem>

export function searchCatalog<R = ListItem>(
  all: PublicProperty[],
  url: URL,
  map: (item: ListItem) => R = (item) => item as unknown as R,
) {
  const q = norm(url.searchParams.get('search') ?? '')
  const op = url.searchParams.get('operationType')
  const type = url.searchParams.get('propertyType')
  const city = url.searchParams.get('city')
  const zone = url.searchParams.get('zone')
  const stratum = numParam(url, 'stratum')
  const bedroomsMin = numParam(url, 'bedroomsMin')
  const bathroomsMin = numParam(url, 'bathroomsMin')
  const parkingMin = numParam(url, 'parkingMin')
  const areaMin = numParam(url, 'areaMin')
  const areaMax = numParam(url, 'areaMax')
  const priceMin = numParam(url, 'priceMin')
  const priceMax = numParam(url, 'priceMax')
  const sort = url.searchParams.get('sort') ?? 'recent'

  let items = all.filter(
    (p) =>
      (!q ||
        norm(
          [p.title, p.description, p.city, p.zone, p.propertyCode].filter(Boolean).join(' '),
        ).includes(q)) &&
      (!op || p.operationType === op) &&
      (!type || p.propertyType === type) &&
      (!city || p.city === city) &&
      (!zone || p.zone === zone) &&
      (stratum === undefined || p.stratum === stratum) &&
      (bedroomsMin === undefined || (p.bedrooms ?? 0) >= bedroomsMin) &&
      (bathroomsMin === undefined || (p.bathrooms ?? 0) >= bathroomsMin) &&
      (parkingMin === undefined || (p.parkingSpots ?? 0) >= parkingMin) &&
      (areaMin === undefined || area(p) >= areaMin) &&
      (areaMax === undefined || area(p) <= areaMax) &&
      (priceMin === undefined || effectivePrice(p) >= priceMin) &&
      (priceMax === undefined || effectivePrice(p) <= priceMax),
  )
  // Los mismos órdenes que la API (destacados primero por defecto).
  if (sort === 'featured')
    items = [...items].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured))
  if (sort === 'recent') items = [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  if (sort === 'area_desc') items = [...items].sort((a, b) => area(b) - area(a))
  if (sort === 'price_asc') items = [...items].sort((a, b) => effectivePrice(a) - effectivePrice(b))
  if (sort === 'price_desc')
    items = [...items].sort((a, b) => effectivePrice(b) - effectivePrice(a))

  const page = Math.max(1, numParam(url, 'page') ?? 1)
  const pageSize = Math.min(48, Math.max(1, numParam(url, 'pageSize') ?? 12))
  const start = (page - 1) * pageSize
  const cityScoped = city ? all.filter((p) => p.city === city) : all
  return {
    items: items
      .slice(start, start + pageSize)
      .map(toListItem)
      .map(map),
    total: items.length,
    page,
    pageSize,
    totalPages: Math.ceil(items.length / pageSize),
    facets: {
      cities: unique(all.map((p) => p.city)).sort(),
      zones: unique(cityScoped.map((p) => p.zone).filter((z): z is string => Boolean(z))).sort(),
      strata: unique(all.map((p) => p.stratum).filter((s): s is number => s !== null)).sort(),
      amenities: unique(all.flatMap((p) => p.amenities)).sort(),
      propertyTypes: unique(all.map((p) => p.propertyType)),
    },
  }
}
