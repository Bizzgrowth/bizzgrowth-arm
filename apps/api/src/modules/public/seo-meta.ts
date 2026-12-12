import {
  breadcrumbLd,
  formatCOP,
  itemListLd,
  ldGraph,
  PROPERTY_TYPE_SEO,
  type PublicProperty,
  type PublicPropertyPage,
  publicContactOf,
  SITE_LANGUAGE,
} from '@inmobiliaria/contracts'
import { absoluteUrl, clip, type SeoMeta } from './seo'
import { fitSentences, joinEs, normalizeKey } from './seo-landing'
import type { TenantRow } from './service'

/*
 * Títulos, descripciones y JSON-LD del catálogo (`/p/:slug`) y de la ficha. Todo sale de
 * los datos publicados de la inmobiliaria y del inmueble: sin ciudades ni cifras fijas, sin datos
 * privados (la dirección y las coordenadas solo con ubicación EXACTA; con aproximada, solo
 * ciudad y región) ni inventados (lo que falta, no se escribe).
 */

const trim = (url: string) => url.replace(/\/$/, '')
const tenantId = (base: string, slug: string) =>
  `${base}/p/${encodeURIComponent(slug)}#inmobiliaria`

/** Precio para SEO; `null` si no se publica (SEC-11: la inmobiliaria oculta sus precios). */
function priceOf(p: PublicProperty): { amount: number; label: string; rent: boolean } | null {
  const rent = p.operationType === 'rent' || (p.isForRent && !p.isForSale)
  const amount = rent ? (p.rentPrice ?? p.price) : p.price
  if (amount === null || amount <= 0) return null
  const money = p.currency === 'COP' ? formatCOP(amount) : `${amount} ${p.currency}`
  return { amount, label: rent ? `${money} / mes` : money, rent }
}

const opPhrase = (p: PublicProperty) =>
  p.operationType === 'rent' || (p.isForRent && !p.isForSale)
    ? 'en arriendo'
    : p.isForSale && p.isForRent
      ? 'en venta y arriendo'
      : 'en venta'

/** Inmobiliaria como `RealEstateAgent` (lo que ella publicó en su catálogo). */
function agentLd(t: TenantRow, base: string): Record<string, unknown> {
  const s = t.publicSettings
  const logo = absoluteUrl(t.logoUrl, base)
  const sameAs = [s.social?.website, s.social?.instagram, s.social?.facebook].filter(
    (v): v is string => typeof v === 'string' && absoluteUrl(v, base) !== null,
  )
  return {
    '@type': 'RealEstateAgent',
    '@id': tenantId(base, t.slug),
    name: t.name,
    url: `${base}/p/${encodeURIComponent(t.slug)}`,
    ...(logo ? { logo, image: logo } : {}),
    ...(t.contactPhone ? { telephone: t.contactPhone } : {}),
    ...(s.contact_email ? { email: s.contact_email } : {}),
    ...(s.address || s.city
      ? {
          address: {
            '@type': 'PostalAddress',
            ...(s.address ? { streetAddress: s.address } : {}),
            ...(s.city ? { addressLocality: s.city } : {}),
            addressCountry: 'CO',
          },
        }
      : {}),
    ...(sameAs.length ? { sameAs } : {}),
  }
}

const listingUrl = (base: string, slug: string, id: string) =>
  `${base}/p/${encodeURIComponent(slug)}/propiedades/${encodeURIComponent(id)}`

/** «apartamentos en venta en Bogotá y Medellín» a partir de la primera página del catálogo. */
function catalogPhrase(page: PublicPropertyPage): string | null {
  const items = page.items
  if (items.length === 0) return null
  const types = [...new Set(items.map((p) => p.propertyType))]
  const sale = items.some((p) => p.operationType === 'sale' || p.isForSale)
  const rent = items.some((p) => p.operationType === 'rent' || p.isForRent)
  const what = types.length === 1 && types[0] ? PROPERTY_TYPE_SEO[types[0]].many : 'inmuebles'
  const op = sale && rent ? 'en venta y arriendo' : rent ? 'en arriendo' : 'en venta'
  const cities = [...new Map(page.facets.cities.map((c) => [normalizeKey(c), c])).values()]
  const where = cities.length > 0 && cities.length <= 3 ? ` en ${joinEs(cities)}` : ''
  return `${what} ${op}${where}`
}

export function tenantMeta(t: TenantRow, appUrl: string, page?: PublicPropertyPage): SeoMeta {
  const base = trim(appUrl)
  const s = t.publicSettings
  const canonical = `${base}/p/${encodeURIComponent(t.slug)}`
  const phrase = page ? catalogPhrase(page) : null
  const where = s.city ? ` en ${s.city}` : ''
  const fallback = `Inmuebles en venta y arriendo${where}. Catálogo de ${t.name}.`
  const generated = phrase
    ? fitSentences([
        `Catálogo de ${t.name}: ${page?.total ?? 0} ${phrase}.`,
        'Fotos, precios y ubicación de cada inmueble.',
        publicContactOf(s)?.channel === 'whatsapp'
          ? 'Agenda tu visita por WhatsApp.'
          : 'Agenda tu visita.',
      ])
    : fallback
  const logo = absoluteUrl(t.logoUrl, appUrl)
  const items = page?.items ?? []
  return {
    // Lo que la inmobiliaria configuró manda; si no, el texto sale de su inventario.
    title: clip(
      s.headline
        ? `${t.name} — ${s.headline}`
        : `Catálogo de ${t.name}${phrase ? `: ${phrase}` : ''}`,
      70,
    ),
    description: clip(s.description || s.headline || generated, 160),
    canonical,
    image: logo,
    type: 'website',
    siteName: t.name,
    jsonLd: ldGraph([
      agentLd(t, base),
      {
        '@type': 'CollectionPage',
        '@id': `${canonical}#pagina`,
        url: canonical,
        name: `Catálogo de ${t.name}`,
        inLanguage: SITE_LANGUAGE,
        about: { '@id': tenantId(base, t.slug) },
      },
      ...(items.length
        ? [
            itemListLd(
              `Inmuebles de ${t.name}`,
              items.map((p) => ({ name: p.title, url: listingUrl(base, t.slug, p.id) })),
            ),
          ]
        : []),
      breadcrumbLd([
        { name: 'Inicio', url: `${base}/` },
        { name: t.name, url: canonical },
      ]),
    ]),
  }
}

/** Tipo de schema.org del inmueble (los de vivienda aceptan área, habitaciones y baños). */
const ITEM_TYPE: Record<PublicProperty['propertyType'], string> = {
  apartment: 'Apartment',
  house: 'SingleFamilyResidence',
  office: 'Place',
  commercial: 'Place',
  warehouse: 'Place',
  land: 'Place',
}

function itemOffered(p: PublicProperty, name: string): Record<string, unknown> {
  const dwelling = ITEM_TYPE[p.propertyType] !== 'Place'
  const area = p.builtArea ?? p.totalArea
  const exact = p.locationPrecision === 'exact'
  const floor = area ? { '@type': 'QuantitativeValue', value: area, unitCode: 'MTK' } : null
  return {
    '@type': ITEM_TYPE[p.propertyType],
    name,
    address: {
      '@type': 'PostalAddress',
      // La dirección y el punto solo salen con ubicación exacta (ya filtrados en el contrato).
      ...(exact && p.address ? { streetAddress: p.address } : {}),
      addressLocality: p.city,
      addressRegion: p.state,
      addressCountry: 'CO',
    },
    ...(exact && p.latitude !== null && p.longitude !== null
      ? { geo: { '@type': 'GeoCoordinates', latitude: p.latitude, longitude: p.longitude } }
      : {}),
    ...(dwelling && floor ? { floorSize: floor } : {}),
    ...(!dwelling && area
      ? {
          additionalProperty: {
            '@type': 'PropertyValue',
            name: 'Área',
            value: area,
            unitCode: 'MTK',
          },
        }
      : {}),
    ...(dwelling && p.bedrooms ? { numberOfRooms: p.bedrooms, numberOfBedrooms: p.bedrooms } : {}),
    ...(dwelling && p.bathrooms ? { numberOfBathroomsTotal: Math.ceil(p.bathrooms) } : {}),
    ...(p.yearBuilt ? { yearBuilt: p.yearBuilt } : {}),
  }
}

/** Nombre del inmueble sin la ciudad repetida al final («Apartamento 406 · <ciudad>» → «Apartamento 406»). */
export function listingName(p: Pick<PublicProperty, 'title' | 'city'>): string {
  const title = p.title.replace(/\s+/g, ' ').trim()
  const parts = title.split(/\s+[·|—–-]\s+/)
  const last = parts[parts.length - 1]
  return parts.length > 1 && last && normalizeKey(last) === normalizeKey(p.city)
    ? parts.slice(0, -1).join(' · ')
    : title
}

export function propertyMeta(
  t: TenantRow,
  p: PublicProperty,
  appUrl: string,
  postedAt?: string,
): SeoMeta {
  const base = trim(appUrl)
  const canonical = listingUrl(base, t.slug, p.id)
  const price = t.publicSettings.show_prices ? priceOf(p) : null
  const name = listingName(p)
  const area = p.builtArea ?? p.totalArea
  const op = /\b(venta|arriendo)\b/i.test(name) ? '' : ` ${opPhrase(p)}`
  const inCity = normalizeKey(name).includes(normalizeKey(p.city)) ? '' : ` en ${p.city}`
  const heading = `${name}${op}${inCity}`
  const areaLabel = area ? `${Math.round(area)} m²` : null
  // «Apartamento 406 en venta en <ciudad> · 71 m² · $ 431.290.000 | <inmobiliaria>»; si es muy
  // largo, se cae el área (y después el precio).
  const titleOf = (parts: (string | null)[]) =>
    `${parts.filter((x): x is string => Boolean(x)).join(' · ')} | ${t.name}`
  let title = titleOf([heading, areaLabel, price?.label ?? null])
  if (title.length > 90) title = titleOf([heading, price?.label ?? areaLabel])
  if (title.length > 90) title = titleOf([heading])
  const where = [p.zone, p.city, p.state].filter(Boolean).join(', ')
  const facts = [
    areaLabel,
    p.bedrooms ? `${p.bedrooms} ${p.bedrooms === 1 ? 'habitación' : 'habitaciones'}` : null,
    p.bathrooms ? `${p.bathrooms} ${p.bathrooms === 1 ? 'baño' : 'baños'}` : null,
    p.parkingSpots
      ? `${p.parkingSpots} ${p.parkingSpots === 1 ? 'parqueadero' : 'parqueaderos'}`
      : null,
    p.storageRooms ? (p.storageRooms === 1 ? 'depósito' : `${p.storageRooms} depósitos`) : null,
  ].filter((f): f is string => f !== null)
  const whatsapp = publicContactOf(t.publicSettings)?.channel === 'whatsapp'
  const lead = fitSentences([
    `${name}${op} en ${where}${facts.length ? `: ${joinEs(facts)}` : ''}.`,
    price ? `Precio: ${price.label}.` : null,
    p.reserved ? 'Reservado.' : null,
    `Agenda tu visita${whatsapp ? ' por WhatsApp' : ''}.`,
  ])
  // Lo que sobre hasta 160 caracteres, con la descripción de la inmobiliaria (sin cortar palabras).
  const room = 160 - lead.length - 1
  const extra = room >= 30 ? clip(p.description, room) : ''
  const description = extra ? `${lead} ${extra}` : lead
  const images = p.images
    .map((i) => absoluteUrl(i, appUrl))
    .filter((u): u is string => u !== null)
    .slice(0, 10)
  const catalog = `${base}/p/${encodeURIComponent(t.slug)}`
  return {
    title,
    description,
    canonical,
    image: images[0] ?? absoluteUrl(t.logoUrl, appUrl),
    imageAlt: heading,
    type: 'article',
    siteName: t.name,
    jsonLd: ldGraph([
      {
        '@type': 'RealEstateListing',
        '@id': `${canonical}#anuncio`,
        url: canonical,
        name: heading,
        description: clip(p.description, 500) || description,
        inLanguage: SITE_LANGUAGE,
        ...(images.length ? { image: images } : {}),
        ...(postedAt ? { datePosted: postedAt } : {}),
        dateModified: p.updatedAt,
        offers: {
          '@type': 'Offer',
          url: canonical,
          ...(price ? { price: price.amount, priceCurrency: p.currency } : {}),
          // la reservada sigue en el portal, pero no está disponible.
          availability: p.reserved ? 'https://schema.org/Reserved' : 'https://schema.org/InStock',
          businessFunction: price?.rent
            ? 'https://purl.org/goodrelations/v1#LeaseOut'
            : 'https://purl.org/goodrelations/v1#Sell',
          seller: { '@id': tenantId(base, t.slug) },
          itemOffered: itemOffered(p, heading),
        },
        provider: { '@id': tenantId(base, t.slug) },
      },
      agentLd(t, base),
      breadcrumbLd([
        { name: 'Inicio', url: `${base}/` },
        { name: t.name, url: catalog },
        { name: heading, url: canonical },
      ]),
    ]),
  }
}
