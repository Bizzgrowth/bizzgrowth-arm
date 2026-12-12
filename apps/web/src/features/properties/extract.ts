import {
  AMENITY_LABELS,
  type PropertyFormInput,
  propertyExtractionSchema,
} from '@inmobiliaria/contracts'
import { api } from '@/lib/api-client'

/*
 * "Extraer datos con IA": `POST /v1/properties/extract { text }` (contrato
 * `property-extraction.ts`). La API reenvía el texto al servicio de IA (`/extract-property`)
 * y devuelve SOLO los campos detectados y válidos, en camelCase. `normalizeExtraction` se
 * conserva como defensa (tolera snake_case y descarta lo que no encaje en el formulario).
 */

type Extracted = Partial<
  Pick<
    PropertyFormInput,
    | 'title'
    | 'description'
    | 'propertyType'
    | 'operationType'
    | 'city'
    | 'state'
    | 'zone'
    | 'amenities'
  >
> & {
  price?: number
  rentPrice?: number
  adminFee?: number
  bedrooms?: number
  bathrooms?: number
  parkingSpots?: number
  totalArea?: number
  builtArea?: number
  stratum?: number
}

const TYPES = ['house', 'apartment', 'land', 'commercial', 'office', 'warehouse'] as const
const OPS = ['sale', 'rent'] as const

const pick = (raw: Record<string, unknown>, camel: string, snake: string): unknown =>
  raw[camel] ?? raw[snake]

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v.replace(/[^\d.]/g, '')) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined
}
const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined

/** Normaliza la respuesta de extracción a campos del formulario (sin `null`). */
export function normalizeExtraction(raw: unknown): Extracted {
  if (typeof raw !== 'object' || raw === null) return {}
  const r = raw as Record<string, unknown>
  const type = pick(r, 'propertyType', 'property_type')
  const op = pick(r, 'operationType', 'operation_type')
  const amenities = Array.isArray(r.amenities)
    ? r.amenities.filter((a): a is string => typeof a === 'string' && a in AMENITY_LABELS)
    : undefined
  const out: Extracted = {
    title: str(r.title)?.slice(0, 200),
    description: str(r.description),
    propertyType: TYPES.find((t) => t === type),
    operationType: OPS.find((o) => o === op),
    city: str(r.city),
    state: str(r.state),
    zone: str(r.zone),
    amenities: amenities && amenities.length > 0 ? amenities : undefined,
    price: num(r.price),
    rentPrice: num(pick(r, 'rentPrice', 'rent_price')),
    adminFee: num(pick(r, 'adminFee', 'admin_fee')),
    bedrooms: num(r.bedrooms),
    bathrooms: num(r.bathrooms),
    parkingSpots: num(pick(r, 'parkingSpots', 'parking_spots')),
    totalArea: num(pick(r, 'totalArea', 'total_area')),
    builtArea: num(pick(r, 'builtArea', 'built_area')),
    stratum: num(r.stratum),
  }
  for (const k of Object.keys(out) as (keyof Extracted)[]) {
    if (out[k] === undefined) delete out[k]
  }
  if (out.rentPrice !== undefined && out.rentPrice <= 0) delete out.rentPrice
  if (out.stratum !== undefined && (out.stratum < 1 || out.stratum > 6)) delete out.stratum
  return out
}

export async function extractPropertyFromText(text: string): Promise<Extracted> {
  const data = await api.post(
    '/v1/properties/extract',
    { text },
    { schema: propertyExtractionSchema },
  )
  return normalizeExtraction(data)
}
