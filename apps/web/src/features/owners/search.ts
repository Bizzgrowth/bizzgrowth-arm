/*
 * Parámetros de la URL de /owners. Validador sin Zod (corre en el bundle inicial):
 *  - `q`        búsqueda (nombre, teléfono o correo)
 *  - `approval` `yes` | `no` (requiere aprobación de visitas)
 *  - `sort`     `recent` (más recientes); por defecto nombre A-Z
 *  - `view`     `table` (lista); por defecto tarjetas
 *  - `page`     página (1 por defecto)
 *  - `owner`    id del propietario abierto en el panel lateral
 *  - `new`      abre el formulario de creación
 */

export interface OwnerSearch {
  q?: string
  approval?: 'yes' | 'no'
  sort?: 'recent'
  view?: 'table'
  page?: number
  owner?: string
  new?: boolean
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validateOwnerSearch(raw: Record<string, unknown>): OwnerSearch {
  const q = typeof raw.q === 'string' ? raw.q.trim().slice(0, 100) : ''
  const page = Number(raw.page)
  return {
    q: q || undefined,
    approval: raw.approval === 'yes' || raw.approval === 'no' ? raw.approval : undefined,
    sort: raw.sort === 'recent' ? 'recent' : undefined,
    view: raw.view === 'table' ? 'table' : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
    owner: typeof raw.owner === 'string' && UUID_RE.test(raw.owner) ? raw.owner : undefined,
    new:
      raw.new === true || raw.new === 'true' || raw.new === 1 || raw.new === '1' ? true : undefined,
  }
}

export const OWNER_PAGE_SIZE = 15

/** URL → query de `GET /v1/owners` (nombres del contrato). */
export function toOwnerApiQuery(s: OwnerSearch) {
  return {
    page: s.page ?? 1,
    pageSize: OWNER_PAGE_SIZE,
    search: s.q,
    requiresVisitApproval: s.approval === 'yes' ? true : s.approval === 'no' ? false : undefined,
    sort: s.sort === 'recent' ? 'createdAt' : 'name',
    order: s.sort === 'recent' ? 'desc' : 'asc',
  }
}
