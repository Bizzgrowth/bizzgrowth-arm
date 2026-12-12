import { listingTitle } from '@inmobiliaria/contracts/site'
import type { CatalogSearch } from '@/features/public-catalog/search'

/*
 * SEO del portal con vocabulario inmobiliario ("Apartamentos en venta en Medellín"). Solo
 * cadenas: lo importa el archivo de ruta (bundle inicial).
 * El portal es NACIONAL y multi-inmobiliaria: estos textos fijos no nombran ciudades. El
 * documento del inicio y de cada búsqueda indexable lo completa la API desde el inventario real
 * (`GET /seo/inicio`): título, descripción, H1 y JSON-LD con las ciudades y tipos publicados. Estos
 * son el respaldo del HTML pre-renderizado (si la API no responde).
 */

export const PORTAL_TITLE = 'Bizzgrowth ARM · Inmuebles en venta y arriendo en Colombia'
export const PORTAL_DESCRIPTION =
  'Apartamentos, casas, oficinas, locales, bodegas y lotes en venta y arriendo en Colombia, con fotos, precios y ubicación. Agenda tu visita por WhatsApp.'

/**
 * "Apartamentos en venta en Medellín · Bizzgrowth ARM" según los filtros; sin filtros, el del
 * inicio. Misma frase que la API (`listingTitle` de contracts).
 */
export function portalTitle(
  s: Pick<CatalogSearch, 'propertyType' | 'operationType' | 'city' | 'zone'>,
) {
  if (!s.propertyType && !s.operationType && !s.city && !s.zone) return PORTAL_TITLE
  return listingTitle(s)
}

/** "Publica con nosotros" (solo cadenas, igual que el resto de este archivo). */
export const PARTNER_TITLE = 'Publica tus inmuebles con nosotros · Bizzgrowth ARM'
export const PARTNER_DESCRIPTION =
  '¿Tienes una inmobiliaria en Colombia? Publica tus inmuebles en Bizzgrowth ARM y atiende a cada interesado por WhatsApp, Instagram y Facebook.'
