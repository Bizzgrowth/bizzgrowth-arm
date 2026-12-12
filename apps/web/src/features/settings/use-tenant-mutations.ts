import {
  type Tenant,
  type TenantUpdateInput,
  tenantLogoResultSchema,
  tenantSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { settingsKeys } from './keys'

/** PATCH /v1/tenant (settings/publicSettings se fusionan en la API). */
export function useUpdateTenant(options: { successMessage?: string; silentError?: boolean } = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: TenantUpdateInput) =>
      api.patch('/v1/tenant', input, { schema: tenantSchema }),
    meta: { successMessage: options.successMessage, silentError: options.silentError },
    onSuccess: (tenant) => {
      qc.setQueryData(settingsKeys.tenant(), tenant)
      // Nombre/logo del tenant viven también en la sesión (barra lateral, menú de usuario).
      void qc.invalidateQueries({ queryKey: queryKeys.session })
    },
  })
}

/** Interruptor optimista de `settings.bot_enabled`. */
export function useToggleBot() {
  const qc = useQueryClient()
  const key = settingsKeys.tenant()
  return useMutation({
    mutationFn: (enabled: boolean) =>
      api.patch('/v1/tenant', { settings: { bot_enabled: enabled } }, { schema: tenantSchema }),
    onMutate: async (enabled) => {
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<Tenant>(key)
      if (previous) {
        qc.setQueryData<Tenant>(key, {
          ...previous,
          settings: { ...previous.settings, bot_enabled: enabled },
        })
      }
      return { previous }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous)
    },
    onSuccess: (tenant) => qc.setQueryData(key, tenant),
  })
}

/**
 * POST /v1/tenant/logo (multipart `file` [+ `source`, `crop`] del editor) → actualiza logo,
 * original y encuadre en caché, y la sesión (barra lateral).
 */
export function useUploadLogo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (form: FormData) =>
      api.post('/v1/tenant/logo', form, { schema: tenantLogoResultSchema }),
    meta: { successMessage: 'Logo actualizado' },
    onSuccess: (result) => {
      qc.setQueryData<Tenant>(settingsKeys.tenant(), (t) => (t ? { ...t, ...result } : t))
      void qc.invalidateQueries({ queryKey: queryKeys.session })
    },
  })
}

/** DELETE /v1/tenant/logo: quita el logo y su original. */
export function useDeleteLogo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete('/v1/tenant/logo', { schema: tenantSchema }),
    meta: { successMessage: 'Logo eliminado' },
    onSuccess: (tenant) => {
      qc.setQueryData(settingsKeys.tenant(), tenant)
      void qc.invalidateQueries({ queryKey: queryKeys.session })
    },
  })
}
