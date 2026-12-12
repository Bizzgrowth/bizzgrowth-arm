import type { OperationType, PropertyType } from './enums'

/*
 * Bizzgrowth ARM, la marca del sitio: FUENTE ÚNICA de sus datos públicos para la web (pie del
 * portal, JSON-LD) y la API (`llms.txt`, documentos SEO). Los valores de
 * contacto son de ejemplo: cada instalación los reemplaza por los suyos. El portal es NACIONAL y
 * multi-inmobiliaria: aquí no va ninguna ciudad de inmuebles (las ciudades de los textos SEO salen
 * del inventario publicado). Sin dirección exacta pública. Solo tipos y funciones puras.
 */

export const SITE = {
  name: 'Bizzgrowth ARM',
  /** Dominio de ejemplo: cada instalación usa el suyo. */
  url: 'https://arm.example.com',
  /** Nombres con los que también la buscan (`WebSite.alternateName`, sitelinks). */
  alternateNames: ['ARM'],
  /** Catálogo de la inmobiliaria de ejemplo en el portal (`/p/horizonte`). */
  slug: 'horizonte',
  /** Llamadas: la línea fija de contacto. */
  phone: { e164: '+573000000001', label: '+57 300 000 0001' },
  /** WhatsApp = la línea del Empleado IA. */
  whatsapp: { e164: '+573000000002', label: '+57 300 000 0002' },
  email: 'contacto@ejemplo.com',
  instagram: { label: '@arm.ejemplo', url: 'https://www.instagram.com/arm.ejemplo/' },
  facebook: {
    label: 'Bizzgrowth ARM en Facebook',
    url: 'https://www.facebook.com/arm.ejemplo',
  },
  /** Ciudad de contacto de la empresa, no la de sus inmuebles. */
  city: 'Bogotá',
  region: 'Bogotá D.C.',
  country: 'CO',
  countryName: 'Colombia',
  /** Horario de visitas a los inmuebles. */
  visitHours: {
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    opens: '09:00',
    closes: '16:00',
    label: 'lunes a sábado de 9:00 a 16:00',
  },
  logoPath: '/brand/arm-logo-color.svg',
  ogImagePath: '/brand/og-arm.jpg',
  description:
    'Bizzgrowth ARM: portal inmobiliario y panel de gestión con un Empleado IA que atiende por WhatsApp, para encontrar inmuebles en venta y arriendo en Colombia.',
} as const

/** Código de verificación de Google Search Console (`<meta>` en el inicio): cada instalación pone el suyo. */
export const GOOGLE_SITE_VERIFICATION = ''

/** Archivo de verificación de Google en la raíz (`apps/web/public`): cada instalación pone el suyo. */
export const GOOGLE_VERIFICATION_FILE = ''

/**
 * Última modificación del CONTENIDO de las páginas informativas (sitemap `lastmod`). Se cambia a
 * mano cuando se edita su texto (no con cada despliegue: un `lastmod` que cambia sin cambios
 * reales hace que Google lo ignore). Los legales usan `LEGAL_DOCUMENTS[*].updatedAt`; el inicio y
 * las búsquedas, el último cambio de su inventario.
 */
export const PAGE_UPDATED_AT: Readonly<Record<string, string>> = {
  '/publica-con-nosotros': '2026-11-30',
}

/** Idioma y región del sitio (hreflang, `og:locale`, `inLanguage`). */
export const SITE_LANGUAGE = 'es-CO'

// --- Frases de búsqueda («Apartamentos en venta en Bogotá») -----------------------------------
// Las comparten el título del portal en el navegador y los documentos SEO de la API: el mismo
// texto en el servidor y tras hidratar.

/** Plural de título, singular y plural en minúscula de cada tipo. */
export const PROPERTY_TYPE_SEO: Readonly<
  Record<PropertyType, { title: string; one: string; many: string }>
> = {
  apartment: { title: 'Apartamentos', one: 'apartamento', many: 'apartamentos' },
  house: { title: 'Casas', one: 'casa', many: 'casas' },
  office: { title: 'Oficinas', one: 'oficina', many: 'oficinas' },
  commercial: { title: 'Locales', one: 'local comercial', many: 'locales comerciales' },
  warehouse: { title: 'Bodegas', one: 'bodega', many: 'bodegas' },
  land: { title: 'Lotes', one: 'lote', many: 'lotes' },
}

export interface ListingFilter {
  propertyType?: PropertyType
  operationType?: OperationType
  city?: string
  zone?: string
}

/** «Apartamentos en venta en Bogotá» (sin ciudad: «en Colombia»). */
export function listingHeading(s: ListingFilter): string {
  const what = s.propertyType ? PROPERTY_TYPE_SEO[s.propertyType].title : 'Inmuebles'
  const op =
    s.operationType === 'sale'
      ? ' en venta'
      : s.operationType === 'rent'
        ? ' en arriendo'
        : ' en venta y arriendo'
  const where = s.zone ?? s.city
  return `${what}${op} en ${where || SITE.countryName}`
}

/** Título de una búsqueda del portal: «Apartamentos en venta en Bogotá · Bizzgrowth ARM». */
export const listingTitle = (s: ListingFilter) => `${listingHeading(s)} · ${SITE.name}`

// --- JSON-LD ---------------------------------------------------------------------------------

type Ld = Record<string, unknown>

const trim = (site: string) => site.replace(/\/+$/, '')

/** `@id` estable del nodo de la organización (el mismo en todas las páginas: un solo «ente» para Google). */
export const organizationId = (site: string) => `${trim(site)}/#organizacion`
export const websiteId = (site: string) => `${trim(site)}/#sitio`

/**
 * La organización como `RealEstateAgent` (inmobiliaria, subtipo de `LocalBusiness`) y `GeneralContractor`
 * (constructora). Horario = el de visitas; contacto = WhatsApp del Empleado IA y la línea fija.
 * `areaServed` = Colombia salvo que se pasen las ciudades con inventario (datos).
 */
export function organizationLd(site: string, areaServed: readonly string[] = []): Ld {
  const base = trim(site)
  const g = SITE
  return {
    '@type': ['RealEstateAgent', 'GeneralContractor'],
    '@id': organizationId(base),
    name: g.name,
    alternateName: g.alternateNames,
    url: `${base}/`,
    logo: `${base}${g.logoPath}`,
    image: [`${base}${g.ogImagePath}`],
    description: g.description,
    telephone: g.phone.e164,
    email: g.email,
    address: {
      '@type': 'PostalAddress',
      addressLocality: g.city,
      addressRegion: g.region,
      addressCountry: g.country,
    },
    areaServed: areaServed.length
      ? areaServed.map((name) => ({ '@type': 'City', name }))
      : { '@type': 'Country', name: g.countryName },
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: g.visitHours.days.map((d) => `https://schema.org/${d}`),
        opens: g.visitHours.opens,
        closes: g.visitHours.closes,
      },
    ],
    contactPoint: [
      {
        '@type': 'ContactPoint',
        contactType: 'sales',
        telephone: g.whatsapp.e164,
        url: `https://wa.me/${g.whatsapp.e164.slice(1)}`,
        availableLanguage: ['es'],
        areaServed: g.country,
      },
      {
        '@type': 'ContactPoint',
        contactType: 'customer service',
        telephone: g.phone.e164,
        email: g.email,
        availableLanguage: ['es'],
        areaServed: g.country,
      },
    ],
    sameAs: [g.instagram.url, g.facebook.url],
  }
}

/** El sitio con su buscador (`/?q=…`, el mismo que envía el formulario del portal sin JS). */
export function websiteLd(site: string): Ld {
  const base = trim(site)
  return {
    '@type': 'WebSite',
    '@id': websiteId(base),
    url: `${base}/`,
    name: SITE.name,
    alternateName: SITE.alternateNames,
    inLanguage: SITE_LANGUAGE,
    publisher: { '@id': organizationId(base) },
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: `${base}/?q={search_term_string}` },
      'query-input': 'required name=search_term_string',
    },
  }
}

/** Migas de pan (`BreadcrumbList`); el último elemento es la página actual. */
export function breadcrumbLd(items: readonly { name: string; url: string }[]): Ld {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      item: it.url,
    })),
  }
}

/** Lista de inmuebles de una página (`ItemList` con la URL y el nombre de cada ficha). */
export function itemListLd(name: string, items: readonly { name: string; url: string }[]): Ld {
  return {
    '@type': 'ItemList',
    name,
    numberOfItems: items.length,
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: it.url,
      name: it.name,
    })),
  }
}

/** Documento JSON-LD con varios nodos (`@graph`): un solo `<script>` por página. */
export function ldGraph(nodes: readonly Ld[]): Ld {
  return { '@context': 'https://schema.org', '@graph': nodes }
}
