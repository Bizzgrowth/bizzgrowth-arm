import type {
  LocationPrecision,
  OperationType,
  Property,
  PropertyDetail,
  PropertyListItem,
  PropertyStatus,
  PropertyType,
  UserRef,
} from '@inmobiliaria/contracts'
import { propertyModerationOf } from '../moderation/service'
import type { OwnerRef, PropertyRow } from './repo'

/*
 * Fila de BD → contrato JSON. Drizzle entrega NUMERIC como string y timestamptz como Date:
 * aquí se convierten a number e ISO 8601. Ningún módulo debe devolver filas crudas.
 */

export const num = (v: string | null | undefined): number | null =>
  v === null || v === undefined ? null : Number(v)
export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null)

export function toProperty(r: PropertyRow): Property {
  return {
    id: r.id,
    tenantId: r.tenantId,
    propertyCode: r.propertyCode,
    title: r.title,
    description: r.description,
    propertyType: r.propertyType as PropertyType,
    operationType: r.operationType as OperationType,
    isForSale: r.isForSale,
    isForRent: r.isForRent,
    price: Number(r.price),
    rentPrice: num(r.rentPrice),
    adminFee: num(r.adminFee),
    currency: r.currency,
    address: r.address,
    city: r.city,
    state: r.state,
    country: r.country,
    zone: r.zone,
    latitude: num(r.latitude),
    longitude: num(r.longitude),
    locationPrecision: r.locationPrecision as LocationPrecision,
    bedrooms: r.bedrooms,
    bathrooms: num(r.bathrooms),
    parkingSpots: r.parkingSpots,
    storageRooms: r.storageRooms,
    totalArea: num(r.totalArea),
    builtArea: num(r.builtArea),
    yearBuilt: r.yearBuilt,
    stratum: r.stratum,
    amenities: r.amenities,
    images: r.images,
    videos: r.videos,
    // Los metadatos de multimedia los agrega el servicio (`attachMedia`).
    media: [],
    status: r.status as PropertyStatus,
    isFeatured: r.isFeatured,
    viewCount: r.viewCount,
    lastViewedAt: iso(r.lastViewedAt),
    ownerId: r.ownerId,
    contactForVisits: r.contactForVisits,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    moderation: propertyModerationOf(r),
  }
}

export function toListItem(
  r: PropertyRow & { owner: OwnerRef | null; assistantShownCount: number },
): PropertyListItem {
  const { description: _omit, ...rest } = toProperty(r)
  // `galleryThumbs` lo completa el servicio con la multimedia de la página (`attachListMedia`).
  return {
    ...rest,
    owner: r.owner,
    galleryThumbs: [],
    assistantShownCount: r.assistantShownCount,
  }
}

export function toDetail(
  r: PropertyRow & { owner: OwnerRef | null; contactForVisitsUser: UserRef | null },
): PropertyDetail {
  return {
    ...toProperty(r),
    owner: r.owner,
    contactForVisitsUser: r.contactForVisitsUser,
    assistantMedia: r.assistantMedia,
  }
}

/** Valor JS → columna NUMERIC (string) para insertar/actualizar. */
export const toNumeric = (v: number | null | undefined): string | null | undefined =>
  v === undefined ? undefined : v === null ? null : String(v)
