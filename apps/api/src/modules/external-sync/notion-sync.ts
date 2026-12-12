import {
  OPERATION_TYPE_LABELS,
  type OperationType,
  PROPERTY_STATUS_LABELS,
  PROPERTY_TYPE_LABELS,
  type PropertyStatus,
  type PropertyType,
} from '@inmobiliaria/contracts'
import { and, eq, inArray } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { owners, properties, propertyMedia } from '../../db/schema'
import type { NotionValues } from '../../integrations/notion/client'
import { withKeyLock } from '../messaging/locks'
import type { NotionTarget } from './config'
import { describeSyncError } from './errors'
import { contentHash, getRef, type RefKey, saveRef } from './refs'

/*
 * Notion = base INTERNA de la inmobiliaria: TODAS sus propiedades (con su estado, también las
 * inactivas o en revisión) y sus propietarios, relacionados. Se crea la página la primera vez,
 * se actualiza al editar y va a la papelera de Notion al borrarse aquí. Datos del propietario
 * (nombre, teléfono, correo) = transmisión a un tercero que elige la inmobiliaria. Fotos: solo las públicas, y solo al crear la página.
 */

type Deps = Pick<AppDeps, 'dbs' | 'data' | 'storage' | 'logger'>
export type NotionOutcome = 'created' | 'updated' | 'unchanged' | 'removed' | 'skipped' | 'error'

type PropertyRow = typeof properties.$inferSelect
type OwnerRow = typeof owners.$inferSelect

async function readProperty(deps: Deps, tenantId: string, id: string) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(properties)
        .where(and(eq(properties.tenantId, tenantId), eq(properties.id, id)))
        .limit(1),
    { readOnly: true },
  )
  return row ?? null
}

async function readOwner(deps: Deps, tenantId: string, id: string) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(owners)
        .where(and(eq(owners.tenantId, tenantId), eq(owners.id, id)))
        .limit(1),
    { readOnly: true },
  )
  return row ?? null
}

/** Fotos públicas (listas y aprobadas) con URL absoluta: Notion las muestra por enlace. */
async function publicPhotos(deps: Deps, row: PropertyRow): Promise<string[]> {
  const urls = row.images.filter((u) => /^https:\/\//i.test(u))
  if (urls.length === 0) return []
  const media = await deps.data.withSystem(
    (tx) =>
      tx
        .select({
          url: propertyMedia.url,
          status: propertyMedia.status,
          mod: propertyMedia.moderationStatus,
        })
        .from(propertyMedia)
        .where(and(eq(propertyMedia.tenantId, row.tenantId), inArray(propertyMedia.url, urls))),
    { readOnly: true },
  )
  const byUrl = new Map(media.map((m) => [m.url, m]))
  return urls.filter((u) => {
    const m = byUrl.get(u)
    return !m || (m.status === 'ready' && m.mod === 'approved')
  })
}

function propertyValues(row: PropertyRow, wasiUrl: string | null): NotionValues {
  const num = (v: string | null) => (v === null ? null : Number(v))
  return {
    title: row.title,
    code: row.propertyCode,
    status: PROPERTY_STATUS_LABELS[row.status as PropertyStatus] ?? row.status,
    operation: OPERATION_TYPE_LABELS[row.operationType as OperationType] ?? row.operationType,
    property_type: PROPERTY_TYPE_LABELS[row.propertyType as PropertyType] ?? row.propertyType,
    price: row.operationType === 'rent' ? (num(row.rentPrice) ?? num(row.price)) : num(row.price),
    city: row.city,
    zone: row.zone,
    address: row.address,
    bedrooms: row.bedrooms,
    bathrooms: num(row.bathrooms),
    area: num(row.builtArea) ?? num(row.totalArea),
    wasi_url: wasiUrl,
  }
}

const ownerValues = (o: OwnerRow): NotionValues => ({
  name: o.name,
  phone: o.phone,
  email: o.email,
})

const fail = async (deps: Deps, key: RefKey, err: unknown): Promise<NotionOutcome> => {
  const f = describeSyncError('notion', err)
  await saveRef(deps, key, { status: 'error', lastError: f.message })
  deps.logger.warn(
    { tenantId: key.tenantId, entity: key.entity, retryable: f.retryable },
    'notion: fallo al sincronizar',
  )
  if (f.retryable) throw new Error(f.message)
  return 'error'
}

/**
 * Página del propietario: la crea si no existe y la actualiza si cambió. Con lock por
 * propietario (dos propiedades del mismo dueño no crean dos páginas). null = no se pudo.
 */
async function ensureOwnerPage(
  deps: Deps,
  target: NotionTarget,
  tenantId: string,
  ownerId: string,
): Promise<string | null> {
  return withKeyLock(deps, `notion-owner:${tenantId}:${ownerId}`, async () => {
    const key: RefKey = { tenantId, entity: 'owner', entityId: ownerId, provider: 'notion' }
    const owner = await readOwner(deps, tenantId, ownerId)
    if (!owner) return null
    const ref = await getRef(deps, key)
    const values = ownerValues(owner)
    const hash = contentHash(values)
    if (ref?.externalId && ref.status === 'synced' && ref.contentHash === hash) {
      return ref.externalId
    }
    try {
      if (ref?.externalId && ref.status !== 'removed') {
        await target.client.updateOwner(ref.externalId, values)
        await saveRef(deps, key, { status: 'synced', contentHash: hash, synced: true })
        return ref.externalId
      }
      const page = await target.client.createOwner(values)
      await saveRef(deps, key, {
        status: 'synced',
        externalId: page.id,
        externalUrl: page.url,
        contentHash: hash,
        synced: true,
      })
      return page.id
    } catch (err) {
      await fail(deps, key, err)
      return null
    }
  })
}

export async function syncPropertyToNotion(
  deps: Deps,
  target: NotionTarget,
  tenantId: string,
  propertyId: string,
): Promise<NotionOutcome> {
  const key: RefKey = { tenantId, entity: 'property', entityId: propertyId, provider: 'notion' }
  const ref = await getRef(deps, key)
  const row = await readProperty(deps, tenantId, propertyId)
  if (!row) {
    if (!ref?.externalId || ref.status === 'removed') return 'skipped'
    try {
      await target.client.archivePage(ref.externalId)
    } catch (err) {
      return fail(deps, key, err)
    }
    await saveRef(deps, key, { status: 'removed', contentHash: null, synced: true })
    return 'removed'
  }
  const ownerPage = row.ownerId ? await ensureOwnerPage(deps, target, tenantId, row.ownerId) : null
  const wasi = await getRef(deps, { ...key, provider: 'wasi' })
  const wasiUrl = wasi?.status === 'synced' ? wasi.externalUrl : null
  const values = propertyValues(row, wasiUrl)
  const hash = contentHash({ values, ownerPage })
  if (ref?.externalId && ref.status === 'synced' && ref.contentHash === hash) return 'unchanged'
  try {
    if (ref?.externalId && ref.status !== 'removed') {
      await target.client.updateProperty(ref.externalId, values, ownerPage)
      await saveRef(deps, key, { status: 'synced', contentHash: hash, synced: true })
      return 'updated'
    }
    const page = await target.client.createProperty(
      values,
      ownerPage,
      await publicPhotos(deps, row),
    )
    await saveRef(deps, key, {
      status: 'synced',
      externalId: page.id,
      externalUrl: page.url,
      contentHash: hash,
      synced: true,
    })
    return 'created'
  } catch (err) {
    return fail(deps, key, err)
  }
}

/** Cambió o se borró un propietario: solo si ya tiene página en Notion. */
export async function syncOwnerToNotion(
  deps: Deps,
  target: NotionTarget,
  tenantId: string,
  ownerId: string,
): Promise<NotionOutcome> {
  const key: RefKey = { tenantId, entity: 'owner', entityId: ownerId, provider: 'notion' }
  const ref = await getRef(deps, key)
  if (!ref?.externalId || ref.status === 'removed') return 'skipped'
  const owner = await readOwner(deps, tenantId, ownerId)
  if (owner) {
    const page = await ensureOwnerPage(deps, target, tenantId, ownerId)
    return page ? 'updated' : 'error'
  }
  try {
    await target.client.archivePage(ref.externalId)
  } catch (err) {
    return fail(deps, key, err)
  }
  await saveRef(deps, key, { status: 'removed', contentHash: null, synced: true })
  return 'removed'
}
