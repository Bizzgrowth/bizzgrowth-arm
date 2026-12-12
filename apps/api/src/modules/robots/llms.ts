import { formatCOP, PROPERTY_TYPE_SEO, SITE } from '@inmobiliaria/contracts'
import { citiesOf, joinEs, type Landing, type LandingItem } from '../public/seo-landing'
import { type CatalogEntry, propertyPath } from './inventory'

/*
 * `llms.txt` (https://llmstxt.org): resumen de lo PÚBLICO para asistentes de IA (ChatGPT,
 * Perplexity, Claude, Copilot…). Quién es Bizzgrowth ARM, cómo agendar una visita, las
 * ciudades y búsquedas con inventario y los inmuebles publicados, todo desde los datos (nada de
 * ciudades fijas). Sin correos ni teléfonos privados: solo los canales públicos de la marca y el
 * enlace de cada ficha (desde allí se escribe a la inmobiliaria que publica).
 */

/** Inmuebles listados uno por uno (el resto queda en el sitemap). */
export const LLMS_MAX_LISTINGS = 100

const safe = (s: string) =>
  s
    .replace(/[[\]\n\r]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

function listingLine(base: string, p: LandingItem): string {
  const op =
    p.operationType === 'rent' || (p.isForRent && !p.isForSale)
      ? 'en arriendo'
      : p.isForSale && p.isForRent
        ? 'en venta y arriendo'
        : 'en venta'
  const facts = [
    `${PROPERTY_TYPE_SEO[p.propertyType].one} ${op}`,
    [p.zone, p.city].filter(Boolean).join(', '),
    p.area ? `${Math.round(p.area)} m²` : null,
    p.price !== null && p.currency === 'COP' ? formatCOP(p.price) : null,
    `publica ${safe(p.tenantName)}`,
  ].filter(Boolean)
  return `- [${safe(p.title)}](${base}${propertyPath(p.slug, p.id)}): ${facts.join(' · ')}`
}

export function renderLlms(
  base: string,
  catalogs: readonly CatalogEntry[],
  items: readonly LandingItem[],
  landings: readonly Landing[],
): string {
  const g = SITE
  const cities = citiesOf(items)
  const lines = [
    `# ${g.name}`,
    '',
    `> ${g.name} es un portal de inmuebles en venta y arriendo en Colombia, abierto a varias inmobiliarias: cualquier persona busca y filtra sin crear cuenta, ve fotos, precio y ubicación, y pregunta por WhatsApp desde cada inmueble.`,
    '',
    'Este archivo describe solo información pública. La gestión interna de las inmobiliarias y los datos de clientes no están disponibles para agentes.',
    '',
    `## Sobre ${g.name}`,
    '',
    `- Visitas a los inmuebles: ${g.visitHours.label}, con cita.`,
    `- Agendar una visita o preguntar: WhatsApp ${g.whatsapp.label} (https://wa.me/${g.whatsapp.e164.slice(1)}), atendido por su Empleado IA y su equipo; llamadas al ${g.phone.label}.`,
    `- Redes: Instagram ${g.instagram.label} (${g.instagram.url}) · Facebook (${g.facebook.url}).`,
    '',
    '## Inventario publicado',
    '',
    items.length
      ? `${items.length} inmueble${items.length === 1 ? '' : 's'} publicado${items.length === 1 ? '' : 's'} en ${cities.length} ciudad${cities.length === 1 ? '' : 'es'}: ${joinEs(cities.slice(0, 20).map((c) => `${c.name} (${c.count})`))}.`
      : 'Hoy no hay inmuebles publicados.',
    '',
    ...(landings.length
      ? [
          '## Búsquedas',
          '',
          ...landings.map((l) => `- [${l.heading}](${base}${l.path}): ${l.count} inmuebles`),
          '',
        ]
      : []),
    ...(items.length
      ? [
          '## Inmuebles',
          '',
          ...items.slice(0, LLMS_MAX_LISTINGS).map((p) => listingLine(base, p)),
          ...(items.length > LLMS_MAX_LISTINGS
            ? [`- (${items.length - LLMS_MAX_LISTINGS} más en el mapa del sitio)`]
            : []),
          '',
        ]
      : []),
    '## Catálogos de inmobiliarias',
    '',
    ...(catalogs.length
      ? catalogs
          .slice(0, 500)
          .map(
            (c) =>
              `- [${safe(c.name)}](${base}/p/${encodeURIComponent(c.slug)}): ${c.properties.length} inmueble${c.properties.length === 1 ? '' : 's'} publicado${c.properties.length === 1 ? '' : 's'}`,
          )
      : ['- (Aún no hay catálogos públicos)']),
    '',
    '## Páginas',
    '',
    `- [Portal de inmuebles](${base}/): búsqueda por ciudad, barrio, tipo, precio, habitaciones y área`,
    `- [Publica con nosotros](${base}/publica-con-nosotros): solicitud para inmobiliarias que quieren publicar sus inmuebles`,
    `- [Términos y condiciones](${base}/terms)`,
    `- [Política de tratamiento de datos personales](${base}/privacy)`,
    `- [Aviso de privacidad](${base}/aviso-de-privacidad)`,
    '',
    '## Opcional',
    '',
    `- [Mapa del sitio](${base}/sitemap.xml): todas las URL públicas, con las fotos de cada inmueble`,
    '',
  ]
  return lines.join('\n')
}
