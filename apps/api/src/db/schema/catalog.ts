import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgView,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Vistas del catálogo público (definidas en la migración 0003_security.sql; `.existing()`
 * => drizzle-kit no las gestiona). Se leen con `withPublicCatalog` (rol app_public).
 */
export const publicCatalogTenants = pgView('public_catalog_tenants', {
  id: uuid('id').notNull(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  logoUrl: text('logo_url'),
  publicSettings: jsonb('public_settings').notNull(),
  contactPhone: text('contact_phone'),
}).existing()

const tz = { withTimezone: true } as const

export const publicCatalogProperties = pgView('public_catalog_properties', {
  id: uuid('id').notNull(),
  tenantId: uuid('tenant_id').notNull(),
  tenantSlug: text('tenant_slug').notNull(),
  propertyCode: text('property_code'),
  title: text('title').notNull(),
  description: text('description'),
  propertyType: text('property_type').notNull(),
  operationType: text('operation_type').notNull(),
  isForSale: boolean('is_for_sale').notNull(),
  isForRent: boolean('is_for_rent').notNull(),
  price: numeric('price', { precision: 15, scale: 2 }).notNull(),
  rentPrice: numeric('rent_price', { precision: 15, scale: 2 }),
  adminFee: numeric('admin_fee', { precision: 15, scale: 2 }),
  currency: text('currency').notNull(),
  address: text('address'),
  city: text('city').notNull(),
  state: text('state').notNull(),
  country: text('country').notNull(),
  zone: text('zone'),
  latitude: numeric('latitude', { precision: 10, scale: 8 }),
  longitude: numeric('longitude', { precision: 11, scale: 8 }),
  bedrooms: integer('bedrooms'),
  bathrooms: numeric('bathrooms', { precision: 3, scale: 1 }),
  parkingSpots: integer('parking_spots'),
  totalArea: numeric('total_area', { precision: 10, scale: 2 }),
  builtArea: numeric('built_area', { precision: 10, scale: 2 }),
  yearBuilt: integer('year_built'),
  stratum: smallint('stratum'),
  amenities: text('amenities').array().notNull(),
  images: text('images').array().notNull(),
  videos: text('videos').array().notNull(),
  isFeatured: boolean('is_featured').notNull(),
  createdAt: timestamp('created_at', tz).notNull(),
  updatedAt: timestamp('updated_at', tz).notNull(),
  /** 0009_maps_geo. */
  locationPrecision: text('location_precision').notNull(),
  /** (0222): al menos una foto publicable (lo mantienen triggers; ver `properties`). */
  hasPublicImage: boolean('has_public_image').notNull(),
  /** (0311): depósitos (cuarto útil), al final de la vista. */
  storageRooms: integer('storage_rooms').notNull(),
  /** (0328): `active` o `reserved` (la reservada se ve con su cinta, sin formularios). */
  status: text('status').notNull(),
}).existing()
