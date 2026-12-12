import { ApiError, buildUrl } from '@/lib/api-client'
import type { LeadSearch } from './search'
import { toLeadListQuery } from './search'

/*
 * Descarga del listado de leads en CSV con los MISMOS filtros y orden de la pantalla
 * (`GET /v1/leads/export`; la API decide qué columnas y datos ve el rol y deja la auditoría).
 */

/** Filtros de la URL → query de la exportación (la del listado, sin página). */
export function toLeadExportQuery(s: LeadSearch) {
  const { page: _page, pageSize: _pageSize, ...rest } = toLeadListQuery(s)
  return rest
}

export interface LeadsDownload {
  /** Filas que trae el archivo. */
  count: number
  /** Leads que coinciden con los filtros (más que `count` si se cortó en el tope). */
  total: number
}

export async function downloadLeadsCsv(search: LeadSearch): Promise<LeadsDownload> {
  const res = await fetch(buildUrl('/v1/leads/export', toLeadExportQuery(search)), {
    credentials: 'include',
  })
  if (!res.ok) {
    throw new ApiError(res.status, `HTTP_${res.status}`, 'No se pudo descargar el listado')
  }
  const name =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'leads.csv'
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  const count = Number(res.headers.get('x-export-count') ?? 0)
  return { count, total: Number(res.headers.get('x-export-total') ?? count) }
}
