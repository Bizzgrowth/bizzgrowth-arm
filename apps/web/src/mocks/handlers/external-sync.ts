import {
  type ExternalSyncProvider,
  externalSyncProviderSchema,
  type PropertySyncItem,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { integrationState } from './integrations'
import { apiError, hoursAgo, json, minutesAgo, requireAdmin, v1 } from './shared-b'

/*
 * Sincronización con Wasi y Notion (mocks de desarrollo). Estado determinista por
 * propiedad: casi todas publicadas, alguna con error y alguna sin publicar.
 */

const configured = (p: ExternalSyncProvider) => {
  const s = integrationState(p)
  return s.configured && s.source === 'tenant'
}
const autoSync = (p: ExternalSyncProvider) => integrationState(p).config.sync_enabled === true

const bucket = (id: string) => [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 7

function itemFor(provider: ExternalSyncProvider, id: string): PropertySyncItem {
  const b = bucket(id)
  const base = {
    provider,
    configured: configured(provider),
    autoSync: autoSync(provider),
    externalUrl: null,
    lastError: null,
    syncedAt: null,
    updatedAt: null,
  }
  if (!base.configured) return { ...base, status: null }
  if (provider === 'wasi' && b === 3) {
    return {
      ...base,
      status: 'error',
      lastError: 'Falta la ciudad «Envigado» en la configuración de Wasi (región y ciudad)',
      updatedAt: minutesAgo(18),
    }
  }
  if (provider === 'wasi' && b === 5) return { ...base, status: null }
  return {
    ...base,
    status: 'synced',
    externalUrl:
      provider === 'wasi'
        ? `https://info.wasi.co/inmueble-${id.slice(0, 8)}`
        : `https://www.notion.so/${id.replaceAll('-', '')}`,
    syncedAt: hoursAgo(1 + b),
    updatedAt: hoursAgo(1 + b),
  }
}

export const externalSyncHandlers: HttpHandler[] = [
  http.get(v1('/integrations/sync/properties/:id'), async ({ params }) => {
    await delay(220)
    const denied = requireAdmin()
    if (denied) return denied
    const id = String(params.id)
    return json({ propertyId: id, items: [itemFor('wasi', id), itemFor('notion', id)] })
  }),

  http.post(v1('/integrations/sync/properties/:id'), async () => {
    await delay(400)
    const denied = requireAdmin()
    if (denied) return denied
    if (!configured('wasi') && !configured('notion')) {
      return apiError(
        409,
        'INVALID_STATE',
        'La integración no está configurada con credenciales propias',
      )
    }
    return json({ queued: 1 }, 202)
  }),

  http.get(v1('/integrations/:kind/sync'), async ({ params }) => {
    await delay(260)
    const denied = requireAdmin()
    if (denied) return denied
    const kind = externalSyncProviderSchema.safeParse(params.kind)
    if (!kind.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    const wasi = kind.data === 'wasi'
    return json({
      provider: kind.data,
      configured: configured(kind.data),
      autoSync: autoSync(kind.data),
      counts: wasi
        ? { synced: 17, pending: 0, error: 1, removed: 2 }
        : { synced: 21, pending: 0, error: 0, removed: 1 },
      lastSyncedAt: minutesAgo(wasi ? 12 : 40),
    })
  }),

  http.post(v1('/integrations/:kind/sync'), async ({ params }) => {
    await delay(600)
    const denied = requireAdmin()
    if (denied) return denied
    const kind = externalSyncProviderSchema.safeParse(params.kind)
    if (!kind.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    if (!configured(kind.data)) {
      return apiError(
        409,
        'INVALID_STATE',
        'La integración no está configurada con credenciales propias',
      )
    }
    return json({ queued: 21 }, 202)
  }),
]
