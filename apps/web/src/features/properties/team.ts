import { paginatedSchema, type User, userSchema } from '@inmobiliaria/contracts'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

/** Equipo activo del tenant (asesores para asignar leads, citas y visitas). */
export const teamQuery = () =>
  queryOptions({
    queryKey: queryKeys.users.list({ isActive: true, pageSize: 100 }),
    queryFn: ({ signal }) =>
      api.get('/v1/users', {
        query: { isActive: true, pageSize: 100 },
        schema: paginatedSchema(userSchema),
        signal,
      }),
    staleTime: STALE_TIMES.users,
    select: (page) => page.items,
  })

/** Miembros que pueden atender (admin y agentes; el rol solo lectura no se asigna). */
export function useAssignableTeam() {
  const query = useQuery(teamQuery())
  const members = useMemo<User[]>(
    () => (query.data ?? []).filter((u) => u.role !== 'read_only' && u.isActive),
    [query.data],
  )
  return { ...query, members }
}
