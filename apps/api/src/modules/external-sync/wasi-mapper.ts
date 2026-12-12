import type { PropertyType } from '@inmobiliaria/contracts'
import { approximateCoordinates, type WasiPropertyInput } from '../../integrations/wasi/client'
import type { PcpRow } from '../public/service'
import type { WasiSyncConfig } from './config'

/*
 * Propiedad del catálogo PÚBLICO → campos de Wasi. Parte de la fila de la vista
 * `public_catalog_properties` (lo mismo que ve el portal): nunca datos del propietario, del
 * asesor ni notas internas. Pin SIEMPRE aproximado (`id_publish_on_map` 2 lo pone el cliente y
 * las coordenadas PUBLICABLES de la vista, que con ubicación aproximada ya son el centro de la
 * celda de SEC-10 (SEC-36), se desplazan con `approximateCoordinates`); dirección solo si la
 * inmobiliaria eligió ubicación exacta (misma regla que el portal); precios solo si los muestra.
 */

/** Mapeo base de nuestros tipos a `id_property_type` de Wasi (guía "Tipos de propiedad"). */
export const WASI_PROPERTY_TYPES: Record<PropertyType, number> = {
  house: 1, // Casa
  apartment: 2, // Apartamento
  commercial: 3, // Local comercial
  office: 4, // Oficina
  land: 5, // Lote / Terreno
  warehouse: 8, // Bodega
}

/** Nombre de ciudad comparable: sin tildes, minúsculas y espacios simples. */
export function normalizeCity(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

export type WasiMapping = { ok: true; input: WasiPropertyInput } | { ok: false; error: string }

const n = (v: string | null | undefined) => {
  if (v === null || v === undefined) return undefined
  const x = Number(v)
  return Number.isFinite(x) ? x : undefined
}

/** Región y ciudad de Wasi para la ciudad de la propiedad (`cities` o los ids por defecto). */
function cityIds(
  city: string,
  cfg: WasiSyncConfig,
): { id_region: number; id_city: number; id_location?: number } | null {
  const target = normalizeCity(city)
  for (const [name, ids] of Object.entries(cfg.cities ?? {})) {
    if (normalizeCity(name) === target) return ids
  }
  const d = cfg.defaults ?? {}
  const sameCity = !cfg.default_city || normalizeCity(cfg.default_city) === target
  if (sameCity && d.id_region && d.id_city) {
    return {
      id_region: d.id_region,
      id_city: d.id_city,
      ...(d.id_location ? { id_location: d.id_location } : {}),
    }
  }
  return null
}

export function toWasiInput(row: PcpRow, showPrices: boolean, cfg: WasiSyncConfig): WasiMapping {
  const d = cfg.defaults ?? {}
  const type = row.propertyType as PropertyType
  const idType = cfg.property_types?.[type] ?? WASI_PROPERTY_TYPES[type]
  if (!d.id_country) {
    return { ok: false, error: 'Falta el país de Wasi (id_country) en la configuración de Wasi' }
  }
  const ids = cityIds(row.city, cfg)
  if (!ids) {
    return {
      ok: false,
      error: `Falta la ciudad «${row.city.slice(0, 60)}» en la configuración de Wasi (región y ciudad)`,
    }
  }
  if (!idType) return { ok: false, error: 'Falta el tipo de inmueble de Wasi' }
  const lat = n(row.latitude)
  const lng = n(row.longitude)
  const pin = lat !== undefined && lng !== undefined ? approximateCoordinates(lat, lng, row.id) : {}
  const forRent = row.isForRent || row.operationType === 'rent'
  const forSale = row.isForSale || row.operationType === 'sale'
  const rent = n(row.rentPrice) ?? (row.operationType === 'rent' ? n(row.price) : undefined)
  const input: WasiPropertyInput = {
    id_property_type: idType,
    id_country: d.id_country,
    id_region: ids.id_region,
    id_city: ids.id_city,
    ...(ids.id_location ? { id_location: ids.id_location } : {}),
    ...(d.id_currency ? { id_currency: d.id_currency } : {}),
    ...(d.id_user ? { id_user: d.id_user } : {}),
    ...(d.id_availability ? { id_availability: d.id_availability } : {}),
    ...(d.id_property_condition ? { id_property_condition: d.id_property_condition } : {}),
    for_sale: forSale,
    for_rent: forRent,
    title: row.title.slice(0, 200),
    observations: row.description?.slice(0, 5000) || undefined,
    address:
      row.locationPrecision === 'exact' && row.address?.trim() ? row.address.trim() : undefined,
    zone: row.zone ?? undefined,
    area: n(row.totalArea),
    built_area: n(row.builtArea),
    // `price` es de venta en una venta, o cuando el canon va aparte (venta y arriendo).
    sale_price:
      showPrices && forSale && (row.operationType === 'sale' || row.rentPrice !== null)
        ? n(row.price)
        : undefined,
    rent_price: showPrices && forRent ? rent : undefined,
    maintenance_fee: showPrices ? n(row.adminFee) : undefined,
    bedrooms: row.bedrooms ?? undefined,
    bathrooms: n(row.bathrooms),
    garages: row.parkingSpots ?? undefined,
    stratum: row.stratum ?? undefined,
    reference: row.propertyCode ?? undefined,
    ...pin,
  }
  return { ok: true, input }
}
