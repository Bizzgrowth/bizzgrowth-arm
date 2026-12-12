import type { PortalListItem } from '@inmobiliaria/contracts'
import { shortMoney } from '../portal-toolbar/filters'

/** Cifra corta sin el "$ " de `formatMoney` (el marcador lleva el suyo pegado). */
const short = (n: number) => `$${shortMoney(n).replace(/^\$\s?/, '')}`

/**
 * Texto del marcador del mapa: "$450 M", "$3,5 M/mes" o "Consultar" si la inmobiliaria
 * oculta los precios (nunca se deduce el precio oculto).
 */
export function pinPrice(p: PortalListItem): string {
  if (!p.tenant.showPrices) return 'Consultar'
  const sale = (p.isForSale || p.operationType === 'sale') && p.price ? p.price : null
  if (sale) return short(sale)
  const rent = p.rentPrice ?? p.price
  return rent ? `${short(rent)}/mes` : 'Consultar'
}
