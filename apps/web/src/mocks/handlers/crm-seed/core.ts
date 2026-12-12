import { fail, ok } from '@inmobiliaria/contracts'
import { HttpResponse } from 'msw'

/* Base de los datos de demostración: ids deterministas, fechas relativas y utilidades de respuesta. */

export const TENANT_ID = '7a3f0c1e-5b2d-4c8e-9f10-2a3b4c5d6e7f'

let counter = 0x1000
/** UUID v4 determinista: `00000000-0000-4000-8000-xxxxxxxxxxxx`. */
export function mockId(): string {
  counter += 1
  return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`
}

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const now = Date.now()
export const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString()
export const nowIso = () => new Date().toISOString()

/** Fecha a las HH:MM de Bogotá (UTC−5) dentro de `days` días. */
export function bogotaAt(days: number, hh: number, mm = 0): string {
  const d = new Date(now + days * DAY)
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(d)
  return new Date(
    `${ymd}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00-05:00`,
  ).toISOString()
}

// ---------------------------------------------------------------------------
// Utilidades de respuesta
// ---------------------------------------------------------------------------

export const okJson = <T>(data: T, status = 200) => HttpResponse.json(ok(data), { status })
export const errorJson = (status: number, code: string, message: string, details?: unknown) =>
  HttpResponse.json(fail(code, message, details), { status })
export const notFound = (what: string) => errorJson(404, 'NOT_FOUND', `${what} no encontrado`)

/**
 * Página de `items`. `map` se aplica SOLO a la página (con el volumen grande de, mapear las
 * 5000 filas en cada petición costaba tareas largas en el hilo principal, donde corre MSW).
 */
export function paginate<T, R = T>(items: T[], url: URL, map?: (item: T) => R) {
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') ?? 20) || 20))
  const start = (page - 1) * pageSize
  const slice = items.slice(start, start + pageSize)
  return {
    items: map ? slice.map(map) : (slice as unknown as R[]),
    total: items.length,
    page,
    pageSize,
    totalPages: Math.ceil(items.length / pageSize),
  }
}

export const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function compare(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === null || a === undefined) return 1
  if (b === null || b === undefined) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), 'es')
}
