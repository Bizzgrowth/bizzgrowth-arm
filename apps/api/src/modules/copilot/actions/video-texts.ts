import { PROPERTY_TYPE_LABELS } from '@inmobiliaria/contracts'
import { REEL, type ReelTexts } from '../../../media-worker/reel/plan'
import type { PropertyRow } from '../format'

/*
 * TEXTOS del video para estados / reels: SOLO datos reales de la ficha (los lee el servidor
 * con la RLS; la IA no escribe precios ni características). Lo único que viene de la persona es el
 * texto destacado opcional («¡Estrena!»), y va tal cual lo dijo, recortado.
 */

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))

/** «$450.000.000» (COP) o «USD 250.000». */
export function moneyText(value: number, currency: string): string {
  const n = Math.round(value).toLocaleString('es-CO')
  return currency === 'COP' ? `$${n}` : `${currency} ${n}`
}

function operation(p: PropertyRow): { kicker: string; rent: boolean } {
  const sale = p.isForSale || (!p.isForRent && p.operationType === 'sale')
  const rent = p.isForRent || (!p.isForSale && p.operationType === 'rent')
  if (sale && rent) return { kicker: 'Venta y arriendo', rent: false }
  return rent ? { kicker: 'En arriendo', rent: true } : { kicker: 'En venta', rent: false }
}

/** Textos del video con los datos de la ficha. `brand` solo cuando la inmobiliaria no tiene logo. */
export function reelTexts(
  p: PropertyRow,
  o: { highlight: string | null; brand: string | null },
): ReelTexts {
  const op = operation(p)
  const type = PROPERTY_TYPE_LABELS[p.propertyType as keyof typeof PROPERTY_TYPE_LABELS]
  const amount = op.rent ? (num(p.rentPrice) ?? num(p.price)) : num(p.price)
  const price =
    amount && amount > 0 ? `${moneyText(amount, p.currency)}${op.rent ? ' /mes' : ''}` : null
  const zone = [p.zone, p.city].filter((s): s is string => Boolean(s?.trim())).join(' · ')
  const facts: string[] = []
  const beds = num(p.bedrooms)
  if (beds) facts.push(`${beds} hab.`)
  const baths = num(p.bathrooms)
  if (baths) facts.push(`${baths.toLocaleString('es-CO')} ${baths === 1 ? 'baño' : 'baños'}`)
  const area = num(p.totalArea) ?? num(p.builtArea)
  if (area) facts.push(`${Math.round(area).toLocaleString('es-CO')} m²`)
  const parking = num(p.parkingSpots)
  if (parking) facts.push(`${parking} parq.`)
  return {
    kicker: type ? `${op.kicker} · ${type}` : op.kicker,
    title: p.title,
    price,
    zone: zone || null,
    facts: facts.length ? facts.join(' · ') : null,
    highlight: o.highlight,
    cta: o.brand ? `Agenda tu visita · ${o.brand}` : 'Agenda tu visita',
  }
}

/**
 * Fotos del video: las posiciones que pidió la persona («la 1, 3 y 7», en ese orden, sin repetir)
 * o, sin pedido, la portada primero y las siguientes hasta 8. null = pidió posiciones que no existen.
 */
export function pickPhotos(images: string[], asked: unknown): { positions: number[] } | null {
  const list = Array.isArray(asked)
    ? asked.map((v) => Math.round(Number(v))).filter((n) => Number.isFinite(n))
    : []
  if (!list.length) {
    return { positions: images.slice(0, REEL.maxPhotos).map((_, i) => i + 1) }
  }
  const valid = [...new Set(list.filter((n) => n >= 1 && n <= images.length))]
  return valid.length ? { positions: valid.slice(0, REEL.maxPhotos) } : null
}

/** Segundos: los pedidos (15–30) o, sin pedido, ~2,8 s por foto (mínimo 15). */
export function pickSeconds(asked: unknown, photos: number): { seconds: number; clamped: boolean } {
  const n = Math.round(Number(asked))
  if (!Number.isFinite(n) || n <= 0) {
    const auto = Math.round(photos * 2.8 + 2)
    return { seconds: Math.min(REEL.maxSeconds, Math.max(REEL.minSeconds, auto)), clamped: false }
  }
  const seconds = Math.min(REEL.maxSeconds, Math.max(REEL.minSeconds, n))
  return { seconds, clamped: seconds !== n }
}
