import {
  type Deleted,
  deletedSchema,
  type Paginated,
  type PropertyCreateInput,
  type PropertyDetail,
  type PropertyListItem,
  type PropertyUpdateInput,
  propertyDetailSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { propertyKeys } from './queries'

type ListPage = Paginated<PropertyListItem>

export function useCreateProperty() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: PropertyCreateInput) =>
      api.post('/v1/properties', input, { schema: propertyDetailSchema }),
    meta: { successMessage: 'Propiedad creada', silentError: true },
    onSuccess: (p) => {
      qc.setQueryData(propertyKeys.detail(p.id), p)
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() })
    },
  })
}

/**
 * Actualización parcial con cambio optimista en el detalle y en todos los listados en caché
 * (destacar, cambiar estado…). Si falla se restaura lo anterior.
 */
export function useUpdateProperty(id: string, { optimistic = false, silent = false } = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: PropertyUpdateInput) =>
      api.patch(`/v1/properties/${id}`, patch, { schema: propertyDetailSchema }),
    meta: silent ? { silentError: true } : undefined,
    onMutate: async (patch) => {
      if (!optimistic) return undefined
      await qc.cancelQueries({ queryKey: propertyKeys.all })
      const detail = qc.getQueryData<PropertyDetail>(propertyKeys.detail(id))
      const lists = qc.getQueriesData<ListPage>({ queryKey: propertyKeys.lists() })
      if (detail) qc.setQueryData(propertyKeys.detail(id), { ...detail, ...patch })
      qc.setQueriesData<ListPage>({ queryKey: propertyKeys.lists() }, (page) =>
        page
          ? {
              ...page,
              items: page.items.map((p) =>
                p.id === id ? ({ ...p, ...patch } as PropertyListItem) : p,
              ),
            }
          : page,
      )
      return { detail, lists }
    },
    onError: (_e, _patch, ctx) => {
      if (!ctx) return
      if (ctx.detail) qc.setQueryData(propertyKeys.detail(id), ctx.detail)
      for (const [key, data] of ctx.lists) qc.setQueryData(key, data)
    },
    onSuccess: (p) => qc.setQueryData(propertyKeys.detail(id), p),
    onSettled: (_p, _e, patch) => {
      // el estado de la propiedad viaja en cada cita (aviso "ya no está disponible").
      if (patch.status) void qc.invalidateQueries({ queryKey: queryKeys.appointments.all })
      return qc.invalidateQueries({ queryKey: propertyKeys.lists() })
    },
  })
}

export function useDeleteProperty() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string): Promise<Deleted> =>
      api.delete(`/v1/properties/${id}`, { schema: deletedSchema }),
    meta: { successMessage: 'Propiedad eliminada' },
    onSuccess: (_d, id) => {
      qc.setQueriesData<ListPage>({ queryKey: propertyKeys.lists() }, (page) =>
        page
          ? { ...page, items: page.items.filter((p) => p.id !== id), total: page.total - 1 }
          : page,
      )
      // Solo si nadie la está mostrando: quitarla con la ficha aún montada hace que la ficha la
      // vuelva a pedir y reciba 404 (E2E intermitente). La ficha la quita al salir (onDeleted).
      qc.removeQueries({ queryKey: propertyKeys.detail(id), type: 'inactive' })
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() })
    },
  })
}

export function useDuplicateProperty() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/properties/${id}/duplicate`, undefined, { schema: propertyDetailSchema }),
    meta: { successMessage: 'Propiedad duplicada (inactiva). Revisa y publícala.' },
    onSuccess: (p) => {
      qc.setQueryData(propertyKeys.detail(p.id), p)
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() })
    },
  })
}
