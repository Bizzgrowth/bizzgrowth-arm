import { and, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { properties } from '../../db/schema'
import { WASI_STATUS_ON_PAGE } from '../../integrations/wasi/client'
import type { WasiTarget } from './config'
import { describeSyncError } from './errors'
import { loadPublicListing, photoBytes, photosProcessing, WASI_MAX_PHOTOS } from './listing'
import { contentHash, dropRef, getRef, type RefKey, saveRef } from './refs'
import { toWasiInput } from './wasi-mapper'

/*
 * Una propiedad → Wasi.
 *  - Publicable (catálogo público) y sin enlace → crear + subir fotos (JPEG).
 *  - Publicable y con enlace → actualizar (y reactivar: `id_status_on_page` 1) + subir las
 *    fotos nuevas. Sin cambios desde el último envío → nada.
 *  - No publicable y publicada → retirar: `id_status_on_page` 2 (Inactivo) o 4 (Eliminado) si
 *    la propiedad ya no existe. Wasi no documenta un borrado.
 *  - Faltan datos de catálogo → estado `error` con el motivo (no se reintenta).
 */

type Deps = Pick<AppDeps, 'dbs' | 'data' | 'storage' | 'env' | 'integrations' | 'logger' | 'cipher'>

export type WasiOutcome = 'published' | 'updated' | 'unchanged' | 'removed' | 'skipped' | 'error'

export interface WasiSyncResult {
  outcome: WasiOutcome
  /** Hay fotos procesándose: conviene volver a intentarlo en un rato. */
  photosPending: boolean
}

async function propertyExists(deps: Pick<AppDeps, 'data'>, tenantId: string, id: string) {
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: properties.id })
        .from(properties)
        .where(and(eq(properties.tenantId, tenantId), eq(properties.id, id)))
        .limit(1),
    { readOnly: true },
  )
  return rows.length > 0
}

export async function syncPropertyToWasi(
  deps: Deps,
  target: WasiTarget,
  tenantId: string,
  propertyId: string,
): Promise<WasiSyncResult> {
  const key: RefKey = { tenantId, entity: 'property', entityId: propertyId, provider: 'wasi' }
  const ref = await getRef(deps, key)
  const listing = await loadPublicListing(deps, tenantId, propertyId)

  if (!listing) {
    if (!ref) return { outcome: 'skipped', photosPending: false }
    if (!ref.externalId) {
      // Nunca llegó a Wasi (p. ej. faltaban datos): no hay nada que retirar.
      await dropRef(deps, key)
      return { outcome: 'skipped', photosPending: false }
    }
    if (ref.status === 'removed') return { outcome: 'unchanged', photosPending: false }
    const exists = await propertyExists(deps, tenantId, propertyId)
    try {
      await target.client.updateProperty(ref.externalId, {
        id_status_on_page: exists ? WASI_STATUS_ON_PAGE.inactive : WASI_STATUS_ON_PAGE.deleted,
      })
    } catch (err) {
      return fail(deps, key, err)
    }
    await saveRef(deps, key, { status: 'removed', contentHash: null, synced: true })
    return { outcome: 'removed', photosPending: false }
  }

  const mapped = toWasiInput(listing.row, listing.showPrices, target.config)
  if (!mapped.ok) {
    await saveRef(deps, key, { status: 'error', lastError: mapped.error })
    return { outcome: 'error', photosPending: false }
  }
  const photos = listing.photos.slice(0, WASI_MAX_PHOTOS)
  const photosPending =
    listing.waiting > 0 && (await photosProcessing(deps, tenantId, listing.row.images))
  const hash = contentHash({ input: mapped.input, photos })
  if (ref?.externalId && ref.status === 'synced' && ref.contentHash === hash) {
    return { outcome: 'unchanged', photosPending }
  }

  let externalId = ref?.externalId ?? null
  let uploaded = ref?.meta.photos ?? []
  const created = !externalId
  try {
    if (!externalId) {
      const res = await target.client.createProperty(mapped.input)
      externalId = res.id
      uploaded = []
      // Se guarda YA el id: si algo falla después, el reintento actualiza en vez de duplicar.
      await saveRef(deps, key, {
        status: 'pending',
        externalId,
        externalUrl: res.url,
        meta: { photos: [] },
      })
    } else {
      await target.client.updateProperty(externalId, {
        ...mapped.input,
        id_status_on_page: WASI_STATUS_ON_PAGE.active,
      })
    }
    for (const url of photos) {
      if (uploaded.includes(url)) continue
      const image = await photoBytes(deps, tenantId, url)
      if (!image) {
        deps.logger.warn({ tenantId, propertyId }, 'wasi: foto sin versión JPEG, se omite')
        continue
      }
      await target.client.uploadImage(externalId, image, uploaded.length + 1)
      uploaded = [...uploaded, url]
      await saveRef(deps, key, { status: 'pending', meta: { photos: uploaded } })
    }
  } catch (err) {
    return fail(deps, key, err)
  }
  await saveRef(deps, key, {
    status: 'synced',
    contentHash: hash,
    meta: { photos: uploaded },
    synced: true,
  })
  return { outcome: created ? 'published' : 'updated', photosPending }
}

/** Guarda el motivo (propio, sin datos del proveedor) y relanza si conviene reintentar. */
async function fail(deps: Deps, key: RefKey, err: unknown): Promise<WasiSyncResult> {
  const f = describeSyncError('wasi', err)
  await saveRef(deps, key, { status: 'error', lastError: f.message })
  deps.logger.warn(
    { tenantId: key.tenantId, propertyId: key.entityId, retryable: f.retryable },
    'wasi: fallo al sincronizar',
  )
  if (f.retryable) throw new Error(f.message)
  return { outcome: 'error', photosPending: false }
}
