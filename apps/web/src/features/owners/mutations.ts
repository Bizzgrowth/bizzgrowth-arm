import {
  type AvailabilityReplaceInput,
  availabilitySlotRowSchema,
  deletedSchema,
  type OwnerCreateInput,
  type OwnerDetail,
  type OwnerUpdateInput,
  ownerDetailSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { ownerKeys } from './queries'

const availabilityResultSchema = z.object({
  slots: z.array(availabilitySlotRowSchema),
  requiresVisitApproval: z.boolean(),
})

/** Alta de propietario. El formulario gestiona los errores (409 → teléfono duplicado). */
export function useCreateOwner() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: OwnerCreateInput) =>
      api.post('/v1/owners', input, { schema: ownerDetailSchema }),
    meta: { silentError: true, successMessage: 'Propietario creado' },
    onSuccess: (owner) => {
      qc.setQueryData(ownerKeys.detail(owner.id), owner)
      void qc.invalidateQueries({ queryKey: ownerKeys.lists() })
    },
  })
}

export function useUpdateOwner(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: OwnerUpdateInput) =>
      api.patch(`/v1/owners/${id}`, input, { schema: ownerDetailSchema }),
    meta: { silentError: true, successMessage: 'Propietario actualizado' },
    onSuccess: (owner) => {
      qc.setQueryData(ownerKeys.detail(id), owner)
      void qc.invalidateQueries({ queryKey: ownerKeys.lists() })
      // Las propiedades muestran el nombre/teléfono del propietario.
      void qc.invalidateQueries({ queryKey: queryKeys.properties.all })
    },
  })
}

export function useDeleteOwner() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/v1/owners/${id}`, { schema: deletedSchema }),
    meta: { successMessage: 'Propietario eliminado' },
    onSuccess: (_r, id) => {
      qc.removeQueries({ queryKey: ownerKeys.detail(id) })
      void qc.invalidateQueries({ queryKey: ownerKeys.lists() })
      void qc.invalidateQueries({ queryKey: queryKeys.properties.all })
    },
  })
}

/** Reemplazo atómico de la disponibilidad semanal (una sola petición PUT). */
export function useReplaceAvailability(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: AvailabilityReplaceInput) =>
      api.put(`/v1/owners/${id}/availability`, input, { schema: availabilityResultSchema }),
    meta: { successMessage: 'Disponibilidad guardada' },
    onSuccess: (result) => {
      qc.setQueryData<OwnerDetail>(ownerKeys.detail(id), (prev) =>
        prev
          ? {
              ...prev,
              availability: result.slots,
              requiresVisitApproval: result.requiresVisitApproval,
            }
          : prev,
      )
      void qc.invalidateQueries({ queryKey: ownerKeys.lists() })
    },
  })
}
