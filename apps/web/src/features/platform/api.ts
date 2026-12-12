import {
  type ModerationDecisionInput,
  moderationMediaItemSchema,
  moderationPropertyDetailSchema,
  moderationPropertySummarySchema,
  type PartnerRequestApproveInput,
  type PartnerRequestUpdateInput,
  type PlatformTenantUpdateInput,
  paginatedSchema,
  partnerRequestApproveResultSchema,
  partnerRequestDetailSchema,
  partnerRequestSummarySchema,
  platformAuditEntrySchema,
  platformInvitationSchema,
  platformMeSchema,
  platformTenantDetailSchema,
  platformTenantSummarySchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import type { AuditSearch, ModerationSearch, RequestSearch, TenantSearch } from './search'

/*
 * Datos de la consola de plataforma (`/platform/*`). La API devuelve 404 genérico a quien no
 * es superadministrador: la guarda de la ruta lo convierte en la misma página 404 del resto.
 */

const keys = queryKeys.platform
export const REQUEST_PAGE_SIZE = 20
export const TENANT_PAGE_SIZE = 24
export const AUDIT_PAGE_SIZE = 30

export const platformMeQuery = queryOptions({
  queryKey: keys.me(),
  queryFn: ({ signal }) => api.get('/platform/me', { schema: platformMeSchema, signal }),
  staleTime: 5 * 60_000,
  retry: false,
})

export { platformOverviewQuery } from './overview-query'

const requestPage = paginatedSchema(partnerRequestSummarySchema)
export const requestListQuery = (s: RequestSearch) => {
  const query = { page: s.page ?? 1, pageSize: REQUEST_PAGE_SIZE, status: s.status, q: s.q }
  return queryOptions({
    queryKey: keys.requests.list(query),
    queryFn: ({ signal }) =>
      api.get('/platform/partner-requests', { query, schema: requestPage, signal }),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  })
}

export const requestDetailQuery = (id: string) =>
  queryOptions({
    queryKey: keys.requests.detail(id),
    queryFn: ({ signal }) =>
      api.get(`/platform/partner-requests/${id}`, { schema: partnerRequestDetailSchema, signal }),
    staleTime: 15_000,
  })

const tenantPage = paginatedSchema(platformTenantSummarySchema)
export const tenantListQuery = (s: TenantSearch) => {
  const query = { page: s.page ?? 1, pageSize: TENANT_PAGE_SIZE, status: s.status, q: s.q }
  return queryOptions({
    queryKey: keys.tenants.list(query),
    queryFn: ({ signal }) => api.get('/platform/tenants', { query, schema: tenantPage, signal }),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  })
}

export const tenantDetailQuery = (id: string) =>
  queryOptions({
    queryKey: keys.tenants.detail(id),
    queryFn: ({ signal }) =>
      api.get(`/platform/tenants/${id}`, { schema: platformTenantDetailSchema, signal }),
    staleTime: 15_000,
  })

const auditPage = paginatedSchema(platformAuditEntrySchema)
export const auditListQuery = (s: AuditSearch) => {
  const query = { page: s.page ?? 1, pageSize: AUDIT_PAGE_SIZE, action: s.action }
  return queryOptions({
    queryKey: keys.audit(query),
    queryFn: ({ signal }) => api.get('/platform/audit-log', { query, schema: auditPage, signal }),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  })
}

// --- Moderación de contenido -----------------------------------------------------------

export const MODERATION_PAGE_SIZE = 20
const moderationKey = (...parts: unknown[]) => [...keys.all, 'moderation', ...parts] as const
const moderationPropertyPage = paginatedSchema(moderationPropertySummarySchema)
const moderationMediaPage = paginatedSchema(moderationMediaItemSchema)

export const moderationPropertiesQuery = (s: ModerationSearch) => {
  const query = {
    page: s.page ?? 1,
    pageSize: MODERATION_PAGE_SIZE,
    view: s.view ?? 'open',
    q: s.q,
    tenantId: s.tenant,
  }
  return queryOptions({
    queryKey: moderationKey('properties', query),
    queryFn: ({ signal }) =>
      api.get('/platform/moderation/properties', {
        query,
        schema: moderationPropertyPage,
        signal,
      }),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  })
}

export const moderationPropertyDetailQuery = (id: string) =>
  queryOptions({
    queryKey: moderationKey('property', id),
    queryFn: ({ signal }) =>
      api.get(`/platform/moderation/properties/${id}`, {
        schema: moderationPropertyDetailSchema,
        signal,
      }),
    staleTime: 10_000,
  })

export const moderationMediaQuery = (s: ModerationSearch) => {
  const query = {
    page: s.page ?? 1,
    pageSize: MODERATION_PAGE_SIZE,
    view: s.view ?? 'open',
    tenantId: s.tenant,
  }
  return queryOptions({
    queryKey: moderationKey('media', query),
    queryFn: ({ signal }) =>
      api.get('/platform/moderation/media', { query, schema: moderationMediaPage, signal }),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  })
}

export function useDecideProperty(id: string) {
  const invalidate = useInvalidatePlatform()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (input: ModerationDecisionInput) =>
      api.post(`/platform/moderation/properties/${id}/decision`, input, {
        schema: moderationPropertyDetailSchema,
      }),
    onSuccess: invalidate,
  })
}

export function useDecideMedia() {
  const invalidate = useInvalidatePlatform()
  return useMutation({
    meta: { silentError: true },
    mutationFn: ({ id, ...input }: ModerationDecisionInput & { id: string }) =>
      api.post(`/platform/moderation/media/${id}/decision`, input, {
        schema: moderationMediaItemSchema,
      }),
    onSuccess: invalidate,
  })
}

/** Tras cualquier escritura: resumen, listas, detalles y auditoría frescos. */
function useInvalidatePlatform() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.all }),
      qc.invalidateQueries({ queryKey: keys.requests.all }),
      qc.invalidateQueries({ queryKey: keys.tenants.all }),
    ])
}

export function useUpdateRequest(id: string) {
  const invalidate = useInvalidatePlatform()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (input: PartnerRequestUpdateInput) =>
      api.patch(`/platform/partner-requests/${id}`, input, { schema: partnerRequestDetailSchema }),
    onSuccess: invalidate,
  })
}

export function useApproveRequest(id: string) {
  const invalidate = useInvalidatePlatform()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (input: PartnerRequestApproveInput) =>
      api.post(`/platform/partner-requests/${id}/approve`, input, {
        schema: partnerRequestApproveResultSchema,
      }),
    onSuccess: invalidate,
  })
}

export function useUpdateTenant(id: string) {
  const invalidate = useInvalidatePlatform()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (input: PlatformTenantUpdateInput) =>
      api.patch(`/platform/tenants/${id}`, input, { schema: platformTenantDetailSchema }),
    onSuccess: invalidate,
  })
}

export function useSetTenantStatus(id: string) {
  const invalidate = useInvalidatePlatform()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (input: { suspend: true; reason: string } | { suspend: false }) =>
      input.suspend
        ? api.post(
            `/platform/tenants/${id}/suspend`,
            { reason: input.reason },
            { schema: platformTenantDetailSchema },
          )
        : api.post(`/platform/tenants/${id}/reactivate`, undefined, {
            schema: platformTenantDetailSchema,
          }),
    onSuccess: invalidate,
  })
}

export function useResendInvite(id: string) {
  const invalidate = useInvalidatePlatform()
  return useMutation({
    meta: { silentError: true },
    mutationFn: () =>
      api.post(`/platform/tenants/${id}/resend-invite`, undefined, {
        schema: platformInvitationSchema,
      }),
    onSuccess: invalidate,
  })
}
