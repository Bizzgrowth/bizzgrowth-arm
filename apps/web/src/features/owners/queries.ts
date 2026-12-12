import { ownerDetailSchema, ownerListItemSchema, paginatedSchema } from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'
import { type OwnerSearch, toOwnerApiQuery } from './search'

export const ownerKeys = queryKeys.owners

const listSchema = paginatedSchema(ownerListItemSchema)

export const ownerListQuery = (search: OwnerSearch) => {
  const query = toOwnerApiQuery(search)
  return queryOptions({
    queryKey: ownerKeys.list(query),
    queryFn: ({ signal }) => api.get('/v1/owners', { query, schema: listSchema, signal }),
    staleTime: STALE_TIMES.owners,
    placeholderData: keepPreviousData,
  })
}

export const ownerDetailQuery = (id: string) =>
  queryOptions({
    queryKey: ownerKeys.detail(id),
    queryFn: ({ signal }) => api.get(`/v1/owners/${id}`, { schema: ownerDetailSchema, signal }),
    staleTime: STALE_TIMES.owners,
  })
