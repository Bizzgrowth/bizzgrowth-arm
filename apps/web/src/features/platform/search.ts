import type { PlatformRequestStatus, TenantStatus } from '@inmobiliaria/contracts'

/*
 * Parámetros de URL de la consola (validadores sin Zod). El panel lateral abierto también va en
 * la URL (`id`): se puede compartir o recargar sin perder el contexto.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REQUEST_STATUSES: readonly PlatformRequestStatus[] = [
  'new',
  'contacted',
  'approved',
  'rejected',
]
const TENANT_STATUSES: readonly TenantStatus[] = ['active', 'suspended']

const text = (v: unknown) =>
  typeof v === 'string' ? v.trim().slice(0, 100) || undefined : undefined
const page = (v: unknown) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 1 ? n : undefined
}
const uuid = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : undefined)

export interface RequestSearch {
  status?: PlatformRequestStatus
  q?: string
  page?: number
  id?: string
}

export function validateRequestSearch(raw: Record<string, unknown>): RequestSearch {
  return {
    status: REQUEST_STATUSES.find((s) => s === raw.status),
    q: text(raw.q),
    page: page(raw.page),
    id: uuid(raw.id),
  }
}

export interface TenantSearch {
  status?: TenantStatus
  q?: string
  page?: number
  id?: string
}

export function validateTenantSearch(raw: Record<string, unknown>): TenantSearch {
  return {
    status: TENANT_STATUSES.find((s) => s === raw.status),
    q: text(raw.q),
    page: page(raw.page),
    id: uuid(raw.id),
  }
}

export type ModerationTab = 'properties' | 'media'
/** Vista: sin revisar (por defecto, sin parámetro), revisadas u ocultas. */
export type ModerationViewFilter = 'reviewed' | 'hidden'

export interface ModerationSearch {
  /** Pestaña: propiedades (por defecto) o fotos y videos. */
  tab?: 'media'
  view?: ModerationViewFilter
  q?: string
  page?: number
  id?: string
  /** Solo las de una inmobiliaria (acceso desde su ficha). */
  tenant?: string
}

const MODERATION_VIEWS: readonly ModerationViewFilter[] = ['reviewed', 'hidden']

export function validateModerationSearch(raw: Record<string, unknown>): ModerationSearch {
  return {
    tab: raw.tab === 'media' ? 'media' : undefined,
    view: MODERATION_VIEWS.find((s) => s === raw.view),
    q: text(raw.q),
    page: page(raw.page),
    id: uuid(raw.id),
    tenant: uuid(raw.tenant),
  }
}

export interface AuditSearch {
  action?: string
  page?: number
}

const AUDIT_PREFIXES = ['partner_request.', 'tenant.', 'property.', 'property_media.'] as const

export function validateAuditSearch(raw: Record<string, unknown>): AuditSearch {
  return {
    action: AUDIT_PREFIXES.find((p) => p === raw.action),
    page: page(raw.page),
  }
}
