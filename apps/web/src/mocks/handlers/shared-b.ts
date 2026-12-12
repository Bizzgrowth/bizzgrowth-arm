import { fail, ok, type UserRole } from '@inmobiliaria/contracts'
import { HttpResponse } from 'msw'
import { API_BASE } from '@/lib/env'

/**
 * Utilidades compartidas por los mocks de dashboard, escalaciones, configuración, facturación,
 * monitor y catálogo público. Estado en memoria (se reinicia al recargar), salvo la sesión, que
 * vive en el mock de auth (`localStorage`).
 */

export const MOCK_TENANT_ID = '6f1c2a4e-3b7d-4c2a-9e51-0a7d5c3b2e10'

export const MOCK_USER_IDS = {
  admin: '1b6f0d3c-6a2e-4f1d-8c3b-5e7a9d2c4f01',
  agent: '2c7a1e4d-7b3f-4a2e-9d4c-6f8b0e3d5a02',
  readOnly: '3d8b2f5e-8c4a-4b3f-ae5d-7a9c1f4e6b03',
} as const

/** `/api/v1/<path>` */
export const v1 = (path: string) => `${API_BASE}/v1${path}`
/** `/api/public/<path>` */
export const pub = (path: string) => `${API_BASE}/public${path}`

export const json = <T>(data: T, status = 200) => HttpResponse.json(ok(data), { status })

export const apiError = (status: number, code: string, message: string, details?: unknown) =>
  HttpResponse.json(fail(code, message, details), { status })

export const uuid = () => crypto.randomUUID()

/** Fecha ISO de hace `minutes` minutos (negativo = futuro). */
export const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
export const hoursAgo = (hours: number) => minutesAgo(hours * 60)
export const daysAgo = (days: number) => minutesAgo(days * 24 * 60)

interface MockAuthDb {
  sessionUserId: string | null
  users: { id: string; role: UserRole; name: string; email: string }[]
}

/** Usuario de la sesión del mock de auth (o null). */
export function mockSessionUser(): { id: string; role: UserRole; name: string } | null {
  try {
    const raw = localStorage.getItem('inmo-mock-db-v2')
    if (!raw) return null
    const db = JSON.parse(raw) as MockAuthDb
    const user = db.users.find((u) => u.id === db.sessionUserId)
    return user ? { id: user.id, role: user.role, name: user.name } : null
  } catch {
    return null
  }
}

/** 403 si el rol de la sesión no es admin (imita `requirePermission` de la API). */
export function requireAdmin() {
  const user = mockSessionUser()
  if (user && user.role !== 'admin') {
    return apiError(403, 'FORBIDDEN', 'No tienes permisos para esta acción')
  }
  return null
}

/** 403 si el rol es solo lectura. */
export function requireWriter() {
  const user = mockSessionUser()
  if (user?.role === 'read_only') {
    return apiError(403, 'FORBIDDEN', 'Tu rol es de solo lectura')
  }
  return null
}

/** Pagina un arreglo con `?page=&pageSize=`. */
export function paginate<T>(items: T[], url: URL, defaultPageSize = 20) {
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1)
  const pageSize = Math.min(
    100,
    Math.max(1, Number(url.searchParams.get('pageSize') ?? defaultPageSize) || defaultPageSize),
  )
  const start = (page - 1) * pageSize
  return {
    items: items.slice(start, start + pageSize),
    total: items.length,
    page,
    pageSize,
    totalPages: Math.ceil(items.length / pageSize),
  }
}

/** Imagen de demostración (Unsplash, solo en mocks de desarrollo). */
export const demoImage = (id: string, w = 1200) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=70`
