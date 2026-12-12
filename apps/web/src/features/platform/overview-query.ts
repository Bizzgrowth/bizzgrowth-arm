import { platformOverviewSchema } from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/*
 * Resumen de la consola de plataforma (`GET /platform/overview`: conteos de solicitudes,
 * inmobiliarias y moderación). Vive aparte de `api.ts` porque también lo usa el panel (la
 * entrada «Consola de plataforma» del menú) y así el resto de esquemas de la consola no
 * entra al bundle inicial. Misma clave de caché en panel y consola: un solo pedido.
 */
export const platformOverviewQuery = queryOptions({
  queryKey: queryKeys.platform.overview(),
  queryFn: ({ signal }) =>
    api.get('/platform/overview', { schema: platformOverviewSchema, signal }),
  staleTime: 30_000,
})
