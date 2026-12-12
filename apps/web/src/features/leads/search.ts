import type { LeadChannel, LeadSource, LeadStatus } from '@inmobiliaria/contracts'

/*
 * Parámetros de la URL de `/leads` (`?view=table&status=qualified&source=whatsapp&sort=score…`).
 * Vista por defecto: tarjetas (`grid`); `view=table` es la lista. El estado es un filtro de
 * selección única (chips con conteo); sin `status` se ven todos.
 * Validador sin Zod ni imports de runtime de contracts: `validateSearch` va en el bundle
 * inicial. Los valores por defecto no se escriben en la URL.
 */

export const LEAD_STATUS_ORDER: readonly LeadStatus[] = [
  'new',
  'qualified',
  'contacted',
  'interested',
  'negotiating',
  'won',
  'lost',
]
const SOURCES: readonly LeadSource[] = [
  'whatsapp',
  'web',
  'manual',
  'referral',
  'instagram',
  'messenger',
]
export const LEAD_CHANNELS: readonly LeadChannel[] = ['whatsapp', 'instagram', 'messenger']
export type LeadVerificationFilter = 'verified' | 'unverified'
const VERIFICATION: readonly LeadVerificationFilter[] = ['verified', 'unverified']
export const LEAD_SORTS = ['lastContactAt', 'createdAt', 'score', 'name'] as const
export type LeadSort = (typeof LEAD_SORTS)[number]

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface LeadSearch {
  view?: 'table'
  page?: number
  q?: string
  status?: LeadStatus
  source?: LeadSource
  /** Canal de atención (WhatsApp, Instagram, Messenger). */
  channel?: LeadChannel
  /** `me`, `unassigned` o el uuid de un asesor. */
  assigned?: string
  /** Verificados / sin verificar ("Me interesa" del portal sin señal real). */
  verification?: LeadVerificationFilter
  /** Solo con cierre sugerido por el asistente pendiente de revisar. */
  review?: 'close'
  sort?: LeadSort
  order?: 'asc' | 'desc'
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  list.includes(v as T) ? (v as T) : undefined

/** Un estado; de enlaces antiguos con varios (`new,qualified` o arreglo) se toma el primero válido. */
function singleStatus(v: unknown): LeadStatus | undefined {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  for (const r of raw) {
    const s = oneOf(LEAD_STATUS_ORDER, String(r).trim())
    if (s) return s
  }
  return undefined
}

export function validateLeadSearch(raw: Record<string, unknown>): LeadSearch {
  const page = Number(raw.page)
  const q = typeof raw.q === 'string' || typeof raw.q === 'number' ? String(raw.q).trim() : ''
  const assigned =
    raw.assigned === 'me' ||
    raw.assigned === 'unassigned' ||
    (typeof raw.assigned === 'string' && UUID_RE.test(raw.assigned))
      ? (raw.assigned as string)
      : undefined
  return {
    view: raw.view === 'table' ? 'table' : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
    q: q ? q.slice(0, 100) : undefined,
    status: singleStatus(raw.status),
    source: oneOf(SOURCES, raw.source),
    channel: oneOf(LEAD_CHANNELS, raw.channel),
    assigned,
    verification: oneOf(VERIFICATION, raw.verification),
    review: raw.review === 'close' ? 'close' : undefined,
    sort: oneOf(LEAD_SORTS, raw.sort),
    order: raw.order === 'asc' || raw.order === 'desc' ? raw.order : undefined,
  }
}

export const LEAD_PAGE_SIZE = 20

/** URL → query de `GET /v1/leads` (nombres del contrato). */
export function toLeadListQuery(s: LeadSearch) {
  return {
    page: s.page ?? 1,
    pageSize: LEAD_PAGE_SIZE,
    status: s.status,
    source: s.source,
    channel: s.channel,
    assignedTo: s.assigned,
    search: s.q,
    verification: s.verification,
    closeSuggestion: s.review === 'close' ? ('pending' as const) : undefined,
    sort: s.sort ?? 'lastContactAt',
    order: s.order ?? (s.sort === 'name' ? 'asc' : 'desc'),
  }
}

/** Filtros que afectan a los conteos por estado (todos menos el estado, la página y el orden). */
export function toLeadCountsQuery(s: LeadSearch) {
  return {
    source: s.source,
    channel: s.channel,
    assignedTo: s.assigned,
    search: s.q,
    verification: s.verification,
    closeSuggestion: s.review === 'close' ? ('pending' as const) : undefined,
  }
}

/** Opciones del selector de orden (valor `campo:dirección`). */
export const LEAD_SORT_OPTIONS = [
  { value: 'lastContactAt:desc', label: 'Último contacto' },
  { value: 'createdAt:desc', label: 'Más recientes' },
  { value: 'score:desc', label: 'Mayor puntaje' },
  { value: 'name:asc', label: 'Nombre (A–Z)' },
] as const

export function leadSortValue(s: LeadSearch): string {
  const sort = s.sort ?? 'lastContactAt'
  return `${sort}:${s.order ?? (sort === 'name' ? 'asc' : 'desc')}`
}

/** `campo:dirección` → parámetros de URL (los valores por defecto no se escriben). */
export function leadSortPatch(value: string): Pick<LeadSearch, 'sort' | 'order'> {
  const [field, dir] = value.split(':')
  const sort = oneOf(LEAD_SORTS, field) ?? 'lastContactAt'
  const fallback = sort === 'name' ? 'asc' : 'desc'
  const order = dir === 'asc' || dir === 'desc' ? dir : fallback
  return {
    sort: sort === 'lastContactAt' ? undefined : sort,
    order: order === fallback ? undefined : order,
  }
}

export function activeLeadFilterCount(s: LeadSearch): number {
  return [s.status, s.source, s.channel, s.assigned, s.verification, s.review].filter(
    (v) => v !== undefined,
  ).length
}
