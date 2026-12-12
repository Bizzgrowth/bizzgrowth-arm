import {
  type CopilotConfig,
  type CopilotImagesConfig,
  copilotImagesStateSchema,
  copilotMemberSchema,
  copilotPhotoVersionsSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'

/*
 * Imágenes con IA del copiloto:
 *  · `GET/PUT /v1/tenant/copilot/images` (solo `settings:manage`): interruptor, topes diarios, fotos
 *    por envío y días de las vistas previas, con el uso de hoy y el precio por imagen.
 *  · `PATCH /v1/tenant/copilot/members/:id` con `canImages` / `canAnalyze` (permisos por persona,
 *    optimistas como el interruptor de cada persona; la API lo audita).
 *  · `GET /v1/tenant/copilot/photo-versions` (`properties:read`): versiones de una foto en la ficha.
 */

const BASE = '/v1/tenant/copilot'
const KEY = ['copilot', 'images'] as const
const CONFIG = ['copilot', 'config'] as const

export const copilotImagesQuery = () =>
  queryOptions({
    queryKey: KEY,
    queryFn: ({ signal }) =>
      api.get(`${BASE}/images`, { schema: copilotImagesStateSchema, signal }),
    staleTime: 10_000,
  })

export function useSaveCopilotImages() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (config: CopilotImagesConfig) =>
      api.put(`${BASE}/images`, config, { schema: copilotImagesStateSchema }),
    onSuccess: (state) => qc.setQueryData(KEY, state),
  })
}

/** Los dos permisos de imágenes de una persona del copiloto. */
export type ImagePermission = 'canImages' | 'canAnalyze'

export const PERMISSION_TEXT: Record<ImagePermission, { on: string; off: string }> = {
  canImages: {
    on: 'ya puede crear y editar imágenes con IA',
    off: 'ya no puede crear ni editar imágenes con IA',
  },
  canAnalyze: { on: 'ya puede analizar imágenes', off: 'ya no puede analizar imágenes' },
}

/** Permiso de imágenes de una persona: cambia al instante y vuelve atrás si la API falla. */
export function useSetMemberPermission() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true },
    mutationFn: ({ id, key, value }: { id: string; key: ImagePermission; value: boolean }) =>
      api.patch(`${BASE}/members/${id}`, { [key]: value }, { schema: copilotMemberSchema }),
    onMutate: async ({ id, key, value }: { id: string; key: ImagePermission; value: boolean }) => {
      await qc.cancelQueries({ queryKey: CONFIG })
      const before = qc.getQueryData<CopilotConfig>(CONFIG)
      if (before) {
        qc.setQueryData<CopilotConfig>(CONFIG, {
          ...before,
          members: before.members.map((m) => (m.id === id ? { ...m, [key]: value } : m)),
        })
      }
      return { before }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.before) qc.setQueryData(CONFIG, ctx.before)
      toast.error('No se pudo cambiar el permiso. Revisa tu conexión e inténtalo de nuevo.')
    },
    onSuccess: (m, { key, value }) =>
      toast.success(`${m.name} ${PERMISSION_TEXT[key][value ? 'on' : 'off']}`),
    onSettled: () => qc.invalidateQueries({ queryKey: CONFIG }),
  })
}

export const photoVersionsQuery = (propertyId: string, url: string, enabled = true) =>
  queryOptions({
    queryKey: ['copilot', 'photo-versions', propertyId, url] as const,
    queryFn: ({ signal }) =>
      api.get(`${BASE}/photo-versions`, {
        query: { propertyId, url },
        schema: copilotPhotoVersionsSchema,
        signal,
      }),
    enabled,
    staleTime: 30_000,
  })
