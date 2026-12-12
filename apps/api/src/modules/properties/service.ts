import {
  canChangePropertyStatus,
  type Deleted,
  type Paginated,
  type PropertyCreateInput,
  type PropertyDetail,
  type PropertyListItem,
  type PropertyListQuery,
  type PropertyStats,
  type PropertyStatus,
  type PropertyUpdateInput,
  type PropertyViewResult,
  paginated,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import type { StorageService } from '../../integrations/storage'
import { audit, shallowDiff } from '../../lib/audit'
import { emitDomainEvent, requestExternalSync } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import { actorUserId, type Scope } from '../../lib/scope'
import { publishEvent } from '../../realtime/hub'
import {
  type AiReviewDeps,
  enqueueAiReview,
  reviewPropertyText,
  withBlockedMedia,
} from '../moderation/service'
import type { PropertyTextInput } from '../moderation/text'
import { deleteKeys, mediaByUrl, releaseUrls } from '../property-media/service'
import {
  type AssistantMediaData,
  assertAssistantMediaMax,
  assistantMediaMax,
  cleanAssistantMedia,
} from './assistant-media'
import { attachListMedia } from './list-media'
import { toDetail, toListItem, toNumeric, toProperty } from './mappers'
import * as repo from './repo'

/*
 * Reglas de negocio de propiedades. Cada operación abre UNA transacción con RLS
 * (`scope.db.run`) y, dentro de ella, escribe auditoría y emite el evento de tiempo real
 * (NOTIFY se entrega solo si la transacción confirma). La E/S externa (storage) va FUERA.
 */

export interface PropertiesDeps extends Partial<AiReviewDeps> {
  storage: StorageService
}

type MediaDeps = Pick<PropertiesDeps, 'storage'>
/**
 * Escritura: multimedia + (opcional) revisión del texto con IA en segundo plano y, el
 * acceso de sistema para leer el tope de fotos elegibles para el asistente.
 */
type WriteDeps = MediaDeps & Partial<AiReviewDeps> & { data?: AssistantMediaData }

/** tope de la selección del asistente, solo si la petición trae selección. */
async function selectionMax(deps: WriteDeps, tenantId: string, selection?: string[]) {
  if (!selection?.length || !deps.data) return null
  return assistantMediaMax(deps.data, tenantId)
}

type ModeratedText = PropertyTextInput & { moderationFlags: repo.PropertyRow['moderationFlags'] }

/** Texto y cifras que revisa la moderación, desde una fila guardada. */
function textOf(r: repo.PropertyRow): ModeratedText {
  const n = (v: string | null) => (v === null ? null : Number(v))
  return {
    title: r.title,
    description: r.description,
    amenities: r.amenities,
    propertyType: r.propertyType,
    operationType: r.operationType,
    isForSale: r.isForSale,
    isForRent: r.isForRent,
    price: Number(r.price),
    rentPrice: n(r.rentPrice),
    currency: r.currency,
    totalArea: n(r.totalArea),
    builtArea: n(r.builtArea),
    bedrooms: r.bedrooms,
    bathrooms: n(r.bathrooms),
    yearBuilt: r.yearBuilt,
    moderationFlags: r.moderationFlags,
  }
}

/** Detalle: metadatos de multimedia (estado, póster, miniatura, versiones) de TODAS sus fotos y videos. */
async function attachMedia(
  tx: Tx,
  deps: MediaDeps,
  tenantId: string,
  p: PropertyDetail,
): Promise<PropertyDetail> {
  const urls = [...p.images, ...p.videos]
  const byUrl = await mediaByUrl(tx, deps.storage, tenantId, urls)
  if (byUrl.size === 0) return p
  // si no se publica por una foto para adultos, se señala cuál.
  return withBlockedMedia({ ...p, media: urls.flatMap((u) => byUrl.get(u) ?? []) }, byUrl)
}

async function detailWithMedia(
  tx: Tx,
  deps: MediaDeps,
  tenantId: string,
  id: string,
): Promise<PropertyDetail> {
  const detail = await repo.findDetail(tx, id)
  if (!detail) throw errors.notFound(NOT_FOUND)
  return attachMedia(tx, deps, tenantId, toDetail(detail))
}

const NOT_FOUND = 'Propiedad'

/** Campos del contrato → columnas (NUMERIC como string). Solo incluye lo definido. */
function toColumns(input: Partial<PropertyCreateInput>) {
  const out: Partial<repo.PropertyInsert> = {}
  const set = <K extends keyof repo.PropertyInsert>(
    k: K,
    v: repo.PropertyInsert[K] | undefined,
  ) => {
    if (v !== undefined) out[k] = v
  }
  set('title', input.title)
  set('description', input.description)
  set('propertyCode', input.propertyCode)
  set('propertyType', input.propertyType)
  set('operationType', input.operationType)
  set('isForSale', input.isForSale)
  set('isForRent', input.isForRent)
  set('price', input.price === undefined ? undefined : String(input.price))
  set('rentPrice', toNumeric(input.rentPrice))
  set('adminFee', toNumeric(input.adminFee))
  set('currency', input.currency)
  set('stratum', input.stratum)
  set('address', input.address)
  set('city', input.city)
  set('state', input.state)
  set('country', input.country)
  set('zone', input.zone)
  set('latitude', toNumeric(input.latitude))
  set('longitude', toNumeric(input.longitude))
  set('locationPrecision', input.locationPrecision)
  set('bedrooms', input.bedrooms)
  set('bathrooms', toNumeric(input.bathrooms))
  set('parkingSpots', input.parkingSpots)
  set('storageRooms', input.storageRooms)
  set('totalArea', toNumeric(input.totalArea))
  set('builtArea', toNumeric(input.builtArea))
  set('yearBuilt', input.yearBuilt)
  set('amenities', input.amenities)
  set('images', input.images)
  set('videos', input.videos)
  set('assistantMedia', input.assistantMedia)
  set('status', input.status)
  set('isFeatured', input.isFeatured)
  set('ownerId', input.ownerId)
  set('contactForVisits', input.contactForVisits)
  return out
}

/** `isForSale`/`isForRent` en false → se derivan de `operationType` (compatibilidad v1). */
function deriveOperationFlags<
  T extends { operationType?: string; isForSale?: boolean; isForRent?: boolean },
>(v: T): T {
  if (v.operationType && v.isForSale === false && v.isForRent === false) {
    return { ...v, isForSale: v.operationType === 'sale', isForRent: v.operationType === 'rent' }
  }
  return v
}

/** Las referencias deben ser del MISMO tenant (la FK sola aceptaría ids de otro tenant). */
async function assertReferences(tx: Tx, input: Partial<PropertyCreateInput>) {
  if (input.ownerId && !(await repo.ownerExists(tx, input.ownerId))) {
    throw errors.validation('Propietario no encontrado', [
      { path: ['ownerId'], message: 'Propietario no encontrado' },
    ])
  }
  if (input.contactForVisits && !(await repo.activeAdvisorExists(tx, input.contactForVisits))) {
    throw errors.validation('Asesor no válido', [
      { path: ['contactForVisits'], message: 'Debe ser un administrador o agente activo' },
    ])
  }
}

export async function listProperties(
  deps: MediaDeps,
  scope: Scope,
  q: PropertyListQuery,
): Promise<Paginated<PropertyListItem>> {
  const items = await scope.db.read(async (tx) => {
    const { rows, total } = await repo.list(tx, q)
    const list = await attachListMedia(tx, deps.storage, scope.auth.tenant.id, rows.map(toListItem))
    return { list, total }
  })
  return paginated(items.list, items.total, q)
}

export async function getProperty(
  deps: MediaDeps,
  scope: Scope,
  id: string,
): Promise<PropertyDetail> {
  return scope.db.read((tx) => detailWithMedia(tx, deps, scope.auth.tenant.id, id))
}

export async function createProperty(
  deps: WriteDeps,
  scope: Scope,
  input: PropertyCreateInput,
): Promise<PropertyDetail> {
  const data = deriveOperationFlags(input)
  // texto obsceno → 422; lo demás se publica al instante (los hallazgos quedan como alertas).
  const review = reviewPropertyText(data, null)
  const max = await selectionMax(deps, scope.auth.tenant.id, data.assistantMedia)
  if (max !== null) {
    data.assistantMedia = cleanAssistantMedia(data.assistantMedia, data.images, data.videos)
    assertAssistantMediaMax(data.assistantMedia, max)
  }
  const detail = await scope.db.run(async (tx) => {
    await assertReferences(tx, data)
    const row = await repo.insert(tx, {
      ...toColumns(data),
      title: data.title,
      propertyType: data.propertyType,
      operationType: data.operationType,
      price: String(data.price),
      city: data.city,
      state: data.state,
      tenantId: scope.auth.tenant.id,
      createdBy: actorUserId(scope),
      moderationFlags: review.flags,
      alertStatus: review.alertStatus ?? null,
    })
    await audit(tx, scope, {
      action: 'property.created',
      entity: 'property',
      entityId: row.id,
      diff: {
        title: row.title,
        propertyCode: row.propertyCode,
        ...(review.flags.length ? { flags: review.flags.map((f) => f.code) } : {}),
      },
    })
    await publishEvent(tx, scope.auth.tenant.id, 'property.updated', {
      id: row.id,
      action: 'created',
    })
    // Wasi/Notion (solo si la inmobiliaria activó la sincronización).
    await requestExternalSync(tx, scope.auth.tenant.id, 'property', row.id)
    return detailWithMedia(tx, deps, scope.auth.tenant.id, row.id)
  })
  await enqueueAiReview(deps, scope.auth.tenant.id, detail.id)
  return detail
}

export async function updateProperty(
  deps: WriteDeps,
  scope: Scope,
  id: string,
  input: PropertyUpdateInput,
): Promise<PropertyDetail> {
  let textChanged = false
  const max = await selectionMax(deps, scope.auth.tenant.id, input.assistantMedia)
  // cambiar solo la selección del asistente no es un cambio del inmueble para Wasi/Notion.
  const onlySelection = Object.keys(input).every((k) => k === 'assistantMedia')
  const detail = await scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id)
    if (!before) throw errors.notFound(NOT_FOUND)
    assertStatusChange(before.status as PropertyStatus, input.status)
    if (max !== null && input.assistantMedia) {
      const selection = cleanAssistantMedia(
        input.assistantMedia,
        input.images ?? before.images,
        input.videos ?? before.videos,
      )
      assertAssistantMediaMax(selection, max)
    }
    const merged = deriveOperationFlags({
      operationType: input.operationType ?? before.operationType,
      isForSale: input.isForSale ?? before.isForSale,
      isForRent: input.isForRent ?? before.isForRent,
    })
    await assertReferences(tx, input)
    // se revisa la propiedad como QUEDARÁ (lo nuevo sobre lo guardado).
    const prev = textOf(before)
    const changes = Object.fromEntries(
      Object.entries({
        title: input.title,
        description: input.description,
        amenities: input.amenities,
        propertyType: input.propertyType,
        operationType: input.operationType,
        price: input.price,
        rentPrice: input.rentPrice,
        currency: input.currency,
        totalArea: input.totalArea,
        builtArea: input.builtArea,
        bedrooms: input.bedrooms,
        bathrooms: input.bathrooms,
        yearBuilt: input.yearBuilt,
      }).filter(([, v]) => v !== undefined),
    ) as Partial<PropertyTextInput>
    const review = reviewPropertyText(
      { ...prev, ...changes, isForSale: merged.isForSale, isForRent: merged.isForRent },
      prev,
    )
    textChanged = review.textChanged
    const values: Partial<repo.PropertyInsert> = {
      ...toColumns(input),
      ...(input.isForSale !== undefined || input.isForRent !== undefined || input.operationType
        ? { isForSale: merged.isForSale, isForRent: merged.isForRent }
        : {}),
      // se recalculan las alertas (corregir el dato las limpia); nunca se retiene nada.
      // Oculta por la plataforma y editada: la base la devuelve a su lista de alertas sola.
      moderationFlags: review.flags,
      ...(review.alertStatus === undefined ? {} : { alertStatus: review.alertStatus }),
    }
    const after = await repo.update(tx, id, values)
    if (!after) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'property.updated',
      entity: 'property',
      entityId: id,
      diff: {
        ...shallowDiff(toProperty(before), toProperty(after), Object.keys(input)),
        ...(after.alertStatus !== before.alertStatus
          ? { alerts: { from: before.alertStatus, to: after.alertStatus } }
          : {}),
        ...(input.assistantMedia
          ? {
              assistantMedia: {
                from: before.assistantMedia.length,
                to: after.assistantMedia.length,
              },
            }
          : {}),
      },
    })
    await publishEvent(tx, scope.auth.tenant.id, 'property.updated', { id, action: 'updated' })
    if (!onlySelection) await requestExternalSync(tx, scope.auth.tenant.id, 'property', id)
    // Al SALIR de `active`, aviso al asesor de las citas futuras (por outbox; no se
    // cancelan solas). Volver a `active` no emite nada: el aviso del panel desaparece solo.
    // al pasar a `reserved` el mismo evento avisa además al propietario (una vez).
    if (before.status === 'active' && after.status !== 'active') {
      await emitDomainEvent(tx, scope.auth.tenant.id, 'property.deactivated', {
        propertyId: id,
        reason: 'manual',
        status: after.status as PropertyStatus,
        at: new Date().toISOString(),
      })
    }
    return detailWithMedia(tx, deps, scope.auth.tenant.id, id)
  })
  if (textChanged) await enqueueAiReview(deps, scope.auth.tenant.id, id)
  return detail
}

/**
 * a «Reservada» solo se llega desde «Activa» (`canChangePropertyStatus`, contracts). 409 con
 * `details.reason = 'PROPERTY_STATUS_TRANSITION'` para que la web muestre el motivo.
 */
function assertStatusChange(from: PropertyStatus, to: PropertyStatus | undefined) {
  if (to === undefined || canChangePropertyStatus(from, to)) return
  throw errors.conflict('Solo una propiedad activa se puede marcar como reservada.', {
    reason: 'PROPERTY_STATUS_TRANSITION',
    from,
    to,
  })
}

/**
 * Borra la propiedad y DESPUÉS de confirmar, sus archivos en storage. Solo se borran archivos
 * del propio tenant (`<tenantId>/…`) que ninguna otra propiedad siga usando (las copias
 * duplicadas comparten imágenes; los placeholders del seed no son del tenant).
 */
export async function deleteProperty(
  deps: PropertiesDeps,
  scope: Scope,
  id: string,
): Promise<Deleted> {
  const tenantId = scope.auth.tenant.id
  const toDelete = await scope.db.run(async (tx) => {
    const row = await repo.remove(tx, id)
    if (!row) throw errors.notFound(NOT_FOUND)
    const urls = [...row.images, ...row.videos]
    const stillUsed = await repo.urlsStillReferenced(tx, urls, id)
    await audit(tx, scope, {
      action: 'property.deleted',
      entity: 'property',
      entityId: id,
      diff: { title: row.title, propertyCode: row.propertyCode, files: urls.length },
    })
    await publishEvent(tx, tenantId, 'property.updated', { id, action: 'deleted' })
    // retirarla de Wasi y archivarla en Notion (el enlace externo sobrevive al borrado).
    await requestExternalSync(tx, tenantId, 'property', id)
    const unused = urls.filter((u) => !stillUsed.has(u))
    // Archivos procesados: TODAS sus versiones (miniatura, póster, WhatsApp, original).
    const mediaKeys = await releaseUrls(tx, tenantId, unused)
    const plainKeys = unused
      .map((u) => deps.storage.keyFromUrl(u))
      .filter((k): k is string => typeof k === 'string' && k.startsWith(`${tenantId}/`))
    return [...new Set([...mediaKeys, ...plainKeys])]
  })
  await deleteKeys({ storage: deps.storage, logger: scope.log }, toDelete)
  return { id, deleted: true }
}

/** Copia: 'Copia de …', inactiva, no destacada, código nuevo, sin vistas. */
export async function duplicateProperty(
  deps: MediaDeps,
  scope: Scope,
  id: string,
): Promise<PropertyDetail> {
  return scope.db.run(async (tx) => {
    const o = await repo.findById(tx, id)
    if (!o) throw errors.notFound(NOT_FOUND)
    const {
      id: _id,
      propertyCode: _code,
      viewCount: _views,
      lastViewedAt: _last,
      createdAt: _c,
      updatedAt: _u,
      ...copy
    } = o
    const row = await repo.insert(tx, {
      ...copy,
      title: `Copia de ${o.title}`.slice(0, 200),
      status: 'inactive',
      isFeatured: false,
      createdBy: scope.auth.userId,
      // La copia hereda la ocultación manual (copiar no la vuelve a mostrar) y sus alertas.
    })
    await audit(tx, scope, {
      action: 'property.duplicated',
      entity: 'property',
      entityId: row.id,
      diff: { sourceId: id },
    })
    await publishEvent(tx, scope.auth.tenant.id, 'property.updated', {
      id: row.id,
      action: 'created',
    })
    await requestExternalSync(tx, scope.auth.tenant.id, 'property', row.id)
    return detailWithMedia(tx, deps, scope.auth.tenant.id, row.id)
  })
}

export async function getPropertyStats(scope: Scope, id: string): Promise<PropertyStats> {
  return scope.db.read(async (tx) => {
    const p = await repo.findById(tx, id)
    if (!p) throw errors.notFound(NOT_FOUND)
    const s = await repo.stats(tx, id)
    return {
      propertyId: id,
      viewCount: p.viewCount,
      lastViewedAt: p.lastViewedAt?.toISOString() ?? null,
      distinctLeads: s.distinctLeads,
      appointments: {
        total: s.appointmentsTotal,
        upcoming: s.upcoming,
        byStatus: s.appointmentsByStatus,
      },
      openEscalations: s.openEscalations,
    }
  })
}

/** P-1: registra una vista (detalle abierto, ficha enviada por el bot…). */
export async function registerView(scope: Scope, id: string): Promise<PropertyViewResult> {
  const row = await scope.db.run((tx) => repo.incrementView(tx, id))
  if (!row?.lastViewedAt) throw errors.notFound(NOT_FOUND)
  return { id: row.id, viewCount: row.viewCount, lastViewedAt: row.lastViewedAt.toISOString() }
}
