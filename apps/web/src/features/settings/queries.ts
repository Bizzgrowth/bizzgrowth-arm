import {
  apiKeySchema,
  automationSchema,
  documentSchema,
  excludedContactSchema,
  integrationStatusSchema,
  paginatedSchema,
  tenantSchema,
  userSchema,
} from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { STALE_TIMES } from '@/lib/stale-times'
import { settingsKeys } from './keys'

export const tenantQuery = queryOptions({
  queryKey: settingsKeys.tenant(),
  queryFn: ({ signal }) => api.get('/v1/tenant', { schema: tenantSchema, signal }),
  staleTime: STALE_TIMES.tenantSettings,
})

const usersPageSchema = paginatedSchema(userSchema)

export const usersQuery = queryOptions({
  queryKey: settingsKeys.users.list({ pageSize: 100 }),
  queryFn: ({ signal }) =>
    api.get('/v1/users', { query: { pageSize: 100 }, schema: usersPageSchema, signal }),
  staleTime: STALE_TIMES.users,
})

export const userQuery = (id: string) =>
  queryOptions({
    queryKey: settingsKeys.users.detail(id),
    queryFn: ({ signal }) => api.get(`/v1/users/${id}`, { schema: userSchema, signal }),
    staleTime: STALE_TIMES.users,
  })

const integrationsSchema = z.object({ items: z.array(integrationStatusSchema) })

export const integrationsQuery = queryOptions({
  queryKey: settingsKeys.integrations.list(),
  queryFn: ({ signal }) => api.get('/v1/integrations', { schema: integrationsSchema, signal }),
})

const automationsSchema = z.object({ items: z.array(automationSchema) })

export const automationsQuery = queryOptions({
  queryKey: settingsKeys.automations.list(),
  queryFn: ({ signal }) => api.get('/v1/automations', { schema: automationsSchema, signal }),
})

const excludedPageSchema = paginatedSchema(excludedContactSchema)

export const excludedQuery = (search: string) =>
  queryOptions({
    queryKey: settingsKeys.excluded.list({ search }),
    queryFn: ({ signal }) =>
      api.get('/v1/excluded-contacts', {
        query: { search: search || undefined, pageSize: 100 },
        schema: excludedPageSchema,
        signal,
      }),
  })

const apiKeysSchema = z.object({ items: z.array(apiKeySchema) })

export const apiKeysQuery = queryOptions({
  queryKey: settingsKeys.apiKeys.list(),
  queryFn: ({ signal }) => api.get('/v1/api-keys', { schema: apiKeysSchema, signal }),
})

const documentsPageSchema = paginatedSchema(documentSchema)

export const documentsQuery = queryOptions({
  queryKey: settingsKeys.documents.list(),
  queryFn: ({ signal }) =>
    api.get('/v1/documents', { query: { pageSize: 100 }, schema: documentsPageSchema, signal }),
})
