import { renderPropertyWhatsapp } from '@inmobiliaria/contracts'
import { formatMoney } from '@/components/shared/formatters'
import type { PublicListItem } from './api'

const HIDDEN_PRICE = { amount: 'Precio a consultar', suffix: null } as const

/**
 * Precio que se muestra: canon mensual en arriendo, precio en venta. Sin precio (la inmobiliaria
 * los oculta: la API ya no los envía, SEC-11) → "Precio a consultar" (igual que tarjeta y ficha).
 */
export function displayPrice(
  p: Pick<PublicListItem, 'operationType' | 'price' | 'rentPrice'>,
  showPrices: boolean,
): { amount: string; suffix: string | null } {
  if (!showPrices) return HIDDEN_PRICE
  if (p.operationType === 'rent') {
    const rent = p.rentPrice ?? p.price
    return rent === null ? HIDDEN_PRICE : { amount: formatMoney(rent), suffix: '/mes' }
  }
  return p.price === null ? HIDDEN_PRICE : { amount: formatMoney(p.price), suffix: null }
}

/** Enlace `wa.me` con mensaje prellenado (solo dígitos del número E.164). */
export function whatsappLink(phone: string, text: string): string {
  return `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
}

export type ContactChannel = 'whatsapp' | 'phone'

/** Enlace de contacto de la inmobiliaria: `wa.me` con el mensaje, o `tel:` para llamar. */
export function contactHref(
  channel: ContactChannel | null | undefined,
  phone: string,
  text: string,
): string {
  return channel === 'phone' ? `tel:${phone}` : whatsappLink(phone, text)
}

/** Enlace público de la ficha (con el dominio en que se navega; vacío al prerenderizar). */
export function propertyPublicUrl(slug: string, id: string): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  return origin
    ? `${origin}/p/${encodeURIComponent(slug)}/propiedades/${encodeURIComponent(id)}`
    : ''
}

/**
 * Mensaje prellenado del botón de WhatsApp de un inmueble: la plantilla que eligió la
 * inmobiliaria (o la de siempre) con el nombre, el código y el ENLACE de la ficha. WhatsApp arma la
 * vista previa con la foto y el Empleado IA reconoce el inmueble por el enlace.
 */
export function propertyWhatsappText(
  p: Pick<PublicListItem, 'propertyCode' | 'title' | 'id'> & { tenant: { slug: string } },
  template?: string | null,
): string {
  return renderPropertyWhatsapp(template, {
    title: p.title,
    code: p.propertyCode,
    url: propertyPublicUrl(p.tenant.slug, p.id),
  })
}

// Uno solo y al primer uso: crear un Intl.NumberFormat por tarjeta costaba en móviles.
let areaFmt: Intl.NumberFormat | undefined
export const formatArea = (m2: number | null) => {
  // Un área en 0 es un dato vacío ("0 m²" no informa): no se muestra.
  if (!m2) return null
  areaFmt ??= new Intl.NumberFormat('es-CO')
  return `${areaFmt.format(m2)} m²`
}

type Priced = Pick<
  PublicListItem,
  'operationType' | 'isForSale' | 'isForRent' | 'price' | 'rentPrice' | 'builtArea' | 'totalArea'
> & { adminFee?: number | null }

/**
 * Precios del mercado colombiano: venta = precio total; arriendo = canon "/mes"; si el inmueble
 * está en venta Y arriendo, ambos. Precio por m² (venta) cuando hay área.
 */
export function priceLines(p: Priced, showPrices: boolean) {
  const hidden = { sale: null, rent: null, perM2: null, admin: null, hidden: true } as const
  if (!showPrices || (p.price === null && p.rentPrice === null)) return hidden
  const forSale = p.isForSale || p.operationType === 'sale'
  const forRent = p.isForRent || p.operationType === 'rent'
  const rentValue = p.rentPrice ?? (p.operationType === 'rent' ? p.price : null)
  const area = p.builtArea || p.totalArea
  const salePrice = forSale && p.price !== null && p.price > 0 ? p.price : null
  const sale = salePrice !== null ? formatMoney(salePrice) : null
  const rent = forRent && rentValue ? formatMoney(rentValue) : null
  if (!sale && !rent) return hidden
  return {
    sale,
    rent,
    perM2: salePrice !== null && area ? `${formatMoney(Math.round(salePrice / area))}/m²` : null,
    admin: p.adminFee ? formatMoney(p.adminFee) : null,
    hidden: false,
  }
}
