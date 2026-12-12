import {
  type PropertyCreateInput,
  type PropertyDetail,
  type PropertyFormInput,
  type PropertyUpdateInput,
  propertyCreateSchema,
} from '@inmobiliaria/contracts'

/**
 * Esquema del formulario = contrato de creación + reglas de UI: precio de venta y/o canon
 * según la operación. (El mínimo de fotos es un aviso de completitud, no bloquea.)
 */
export const propertyFormSchema = propertyCreateSchema.superRefine((v, ctx) => {
  const sale = v.operationType === 'sale' || v.isForSale
  const rent = v.operationType === 'rent' || v.isForRent
  if (sale && !(v.price > 0)) {
    ctx.addIssue({ code: 'custom', path: ['price'], message: 'Ingresa el precio de venta' })
  }
  if (rent && !(typeof v.rentPrice === 'number' && v.rentPrice > 0)) {
    ctx.addIssue({ code: 'custom', path: ['rentPrice'], message: 'Ingresa el canon de arriendo' })
  }
})

export type PropertyFormValues = PropertyFormInput

export const EMPTY_PROPERTY_FORM: PropertyFormValues = {
  title: '',
  description: '',
  propertyCode: null,
  propertyType: 'apartment',
  operationType: 'sale',
  isForSale: false,
  isForRent: false,
  price: null,
  rentPrice: null,
  adminFee: null,
  currency: 'COP',
  stratum: null,
  address: '',
  city: '',
  state: '',
  country: 'Colombia',
  zone: '',
  latitude: null,
  longitude: null,
  locationPrecision: 'approximate',
  bedrooms: 0,
  bathrooms: 0,
  parkingSpots: 0,
  storageRooms: 0,
  totalArea: null,
  builtArea: null,
  yearBuilt: null,
  amenities: [],
  images: [],
  videos: [],
  assistantMedia: [],
  status: 'active',
  isFeatured: false,
  ownerId: null,
  contactForVisits: null,
}

/** Detalle de la API → valores del formulario de edición. */
export function toFormValues(p: PropertyDetail): PropertyFormValues {
  return {
    title: p.title,
    description: p.description ?? '',
    propertyCode: p.propertyCode,
    propertyType: p.propertyType,
    operationType: p.operationType,
    // El "otro" modo de operación se marca solo si es adicional al principal.
    isForSale: p.operationType === 'rent' && p.isForSale,
    isForRent: p.operationType === 'sale' && p.isForRent,
    price: p.price || null,
    rentPrice: p.rentPrice,
    adminFee: p.adminFee,
    currency: p.currency,
    stratum: p.stratum,
    address: p.address ?? '',
    city: p.city,
    state: p.state,
    country: p.country,
    zone: p.zone ?? '',
    latitude: p.latitude,
    longitude: p.longitude,
    locationPrecision: p.locationPrecision,
    bedrooms: p.bedrooms ?? 0,
    bathrooms: p.bathrooms ?? 0,
    parkingSpots: p.parkingSpots ?? 0,
    storageRooms: p.storageRooms ?? 0,
    totalArea: p.totalArea,
    builtArea: p.builtArea,
    yearBuilt: p.yearBuilt,
    amenities: p.amenities,
    images: p.images,
    videos: p.videos,
    assistantMedia: p.assistantMedia,
    status: p.status,
    isFeatured: p.isFeatured,
    ownerId: p.ownerId,
    contactForVisits: p.contactForVisits,
  }
}

/** Normaliza la salida: la operación principal siempre queda marcada en isForSale/isForRent. */
export function toCreateInput(v: PropertyCreateInput): PropertyCreateInput {
  return {
    ...v,
    description: v.description?.trim() ? v.description.trim() : null,
    zone: v.zone?.trim() ? v.zone.trim() : null,
    isForSale: v.isForSale || v.operationType === 'sale',
    isForRent: v.isForRent || v.operationType === 'rent',
    price: v.operationType === 'rent' && !v.isForSale ? (v.price ?? 0) : v.price,
  }
}

/** Solo los campos que cambiaron (PATCH). Comparación estructural por JSON. */
export function diffForUpdate(
  before: PropertyCreateInput,
  after: PropertyCreateInput,
): PropertyUpdateInput {
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(after) as (keyof PropertyCreateInput)[]) {
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) {
      patch[key] = after[key] ?? null
    }
  }
  return patch as PropertyUpdateInput
}
