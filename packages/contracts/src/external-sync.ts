import { z } from 'zod'
import { isoDateTimeSchema } from './common'
import { EXTERNAL_SYNC_PROVIDERS, EXTERNAL_SYNC_STATUSES } from './enums'

/*
 * Sincronización de propiedades con Wasi (portal público de listados) y Notion (base
 * interna "Propiedades" + "Propietarios"). Solo administradores (`integrations:manage`).
 *   GET  /v1/integrations/:kind/sync              → ExternalSyncSummary (kind = wasi | notion)
 *   POST /v1/integrations/:kind/sync              → ExternalSyncQueued ("Publicar todo")
 *   GET  /v1/integrations/sync/properties/:id     → PropertySyncStatus (ficha de la propiedad)
 *   POST /v1/integrations/sync/properties/:id     → ExternalSyncQueued ("Sincronizar ahora")
 * Lo que se envía y lo que NO: docs/arquitectura/INTEGRACIONES.md §16.
 */

export const externalSyncProviderSchema = z.enum(EXTERNAL_SYNC_PROVIDERS)
export const externalSyncStatusSchema = z.enum(EXTERNAL_SYNC_STATUSES)

export const EXTERNAL_SYNC_PROVIDER_LABELS = { wasi: 'Wasi', notion: 'Notion' } as const

export const EXTERNAL_SYNC_STATUS_LABELS = {
  pending: 'Pendiente',
  synced: 'Publicada',
  error: 'Error',
  removed: 'Retirada',
} as const

/** Estado de una propiedad en un proveedor. `status: null` = nunca se envió. */
export const propertySyncItemSchema = z.object({
  provider: externalSyncProviderSchema,
  /** La integración está configurada con credenciales propias de la inmobiliaria. */
  configured: z.boolean(),
  /** Sincronización automática activada. */
  autoSync: z.boolean(),
  status: externalSyncStatusSchema.nullable(),
  /** Enlace a la ficha en el proveedor (si el proveedor lo devuelve). */
  externalUrl: z.string().nullable(),
  /** Motivo del último fallo, en español y sin datos del proveedor. */
  lastError: z.string().nullable(),
  syncedAt: isoDateTimeSchema.nullable(),
  updatedAt: isoDateTimeSchema.nullable(),
})
export type PropertySyncItem = z.infer<typeof propertySyncItemSchema>

export const propertySyncStatusSchema = z.object({
  propertyId: z.uuid(),
  items: z.array(propertySyncItemSchema),
})
export type PropertySyncStatus = z.infer<typeof propertySyncStatusSchema>

/** Resumen de la tarjeta de la integración (propiedades por estado). */
export const externalSyncSummarySchema = z.object({
  provider: externalSyncProviderSchema,
  configured: z.boolean(),
  autoSync: z.boolean(),
  counts: z.object({
    pending: z.number().int().nonnegative(),
    synced: z.number().int().nonnegative(),
    error: z.number().int().nonnegative(),
    removed: z.number().int().nonnegative(),
  }),
  lastSyncedAt: isoDateTimeSchema.nullable(),
})
export type ExternalSyncSummary = z.infer<typeof externalSyncSummarySchema>

/** Trabajos encolados por "Publicar todo" / "Sincronizar ahora". */
export const externalSyncQueuedSchema = z.object({ queued: z.number().int().nonnegative() })
export type ExternalSyncQueued = z.infer<typeof externalSyncQueuedSchema>
