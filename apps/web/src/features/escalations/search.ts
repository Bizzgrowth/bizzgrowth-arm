import type {
  EscalationCategory,
  EscalationPriority,
  EscalationStatus,
} from '@inmobiliaria/contracts'
import type { EscalationFilters } from './api'

/*
 * Validador de `?status=&priority=&category=&assigned=&propertyId=&q=&page=` SIN Zod ni el barril
 * de contracts (va en el bundle inicial por `validateSearch`). Valores desconocidos se descartan.
 */

const STATUSES: readonly EscalationStatus[] = ['open', 'in_progress', 'resolved', 'closed']
const PRIORITIES: readonly EscalationPriority[] = ['normal', 'high', 'critical']
const CATEGORIES: readonly EscalationCategory[] = [
  'plomeria',
  'electricidad',
  'estructura',
  'cerrajeria',
  'fumigacion',
  'electrodomesticos',
  'otro',
]
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined

/** En la URL `status` es opcional: sin él se ven todas ("Todas", la pestaña por defecto). */
export type EscalationsSearch = EscalationFilters

export function validateEscalationsSearch(search: Record<string, unknown>): EscalationsSearch {
  const assigned =
    search.assigned === 'me' ||
    search.assigned === 'unassigned' ||
    (typeof search.assigned === 'string' && UUID_RE.test(search.assigned))
      ? (search.assigned as string)
      : undefined
  const q =
    typeof search.q === 'string' && search.q.trim() ? search.q.trim().slice(0, 100) : undefined
  const pageNum = Number(search.page)
  return {
    status: pick(STATUSES, search.status),
    priority: pick(PRIORITIES, search.priority),
    category: pick(CATEGORIES, search.category),
    assigned,
    propertyId:
      typeof search.propertyId === 'string' && UUID_RE.test(search.propertyId)
        ? search.propertyId
        : undefined,
    q,
    page: Number.isInteger(pageNum) && pageNum > 1 ? pageNum : undefined,
  }
}
