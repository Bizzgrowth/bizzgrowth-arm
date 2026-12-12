import type { AuthSession } from '@inmobiliaria/contracts'
import { type QueryClient, queryOptions, useQuery } from '@tanstack/react-query'
import { setAppTimezone } from '@/features/properties/format'
import { ApiError } from '@/lib/api-client'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

/**
 * Lee la sesión de Better Auth (`GET /api/auth/get-session`). Se hace con `fetch` directo para
 * no cargar el cliente de Better Auth en el arranque: el cliente completo (`auth-client.ts`)
 * solo se descarga en las pantallas de auth y al cerrar sesión.
 */
export async function fetchSession(signal?: AbortSignal): Promise<AuthSession | null> {
  // El esquema (Zod) se descarga en paralelo a la petición: no bloquea el arranque.
  const contracts = import('@inmobiliaria/contracts')
  let res: Response
  try {
    res = await fetch(`${API_BASE}/auth/get-session`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError(0, 'NETWORK_ERROR', 'No se pudo conectar con el servidor')
  }
  if (res.status === 401) return null
  if (!res.ok) throw new ApiError(res.status, 'SESSION_ERROR', 'No se pudo leer la sesión')
  const data: unknown = await res.json().catch(() => null)
  if (data === null) return null
  const { authSessionSchema } = await contracts
  const parsed = authSessionSchema.safeParse(data)
  if (!parsed.success) {
    throw new ApiError(
      res.status,
      'INVALID_SESSION',
      'La sesión recibida no tiene el formato esperado',
    )
  }
  // Fechas y citas en la zona horaria del tenant (5.5).
  setAppTimezone(parsed.data?.tenant.timezone)
  return parsed.data
}

export const sessionQueryOptions = queryOptions({
  queryKey: queryKeys.session,
  queryFn: ({ signal }) => fetchSession(signal),
  staleTime: STALE_TIMES.session,
  retry: false,
})

/**
 * Sesión para las guardas: usa la caché si está fresca. Si la API falla se trata como
 * "sin sesión" (el login mostrará el error real al intentar entrar).
 */
export async function getSession(queryClient: QueryClient): Promise<AuthSession | null> {
  try {
    return await queryClient.ensureQueryData(sessionQueryOptions)
  } catch (e) {
    if (import.meta.env.DEV) console.error('[auth] no se pudo obtener la sesión', e)
    return null
  }
}

/** Sesión actual (dentro del layout autenticado siempre existe salvo al cerrar sesión). */
export function useSession() {
  return useQuery(sessionQueryOptions).data ?? null
}
