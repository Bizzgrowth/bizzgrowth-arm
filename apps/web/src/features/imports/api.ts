import {
  type DataImport,
  dataImportSchema,
  type ImportConfirmInput,
  type ImportEntity,
  type ImportFormat,
  type ImportMapping,
  importPreviewSchema,
  paginatedSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError, api, buildUrl } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/*
 * Importación masiva — consultas y acciones contra `/v1/imports`. La API valida todo de
 * nuevo (permiso `imports:manage` + `<entidad>:write`, límites, tipo por contenido).
 */

export const importKeys = {
  all: ['imports'] as const,
  list: (entity: ImportEntity) => ['imports', 'list', entity] as const,
  detail: (id: string) => ['imports', 'detail', id] as const,
}

const ACTIVE = new Set(['queued', 'processing'])
export const isActive = (imp: Pick<DataImport, 'status'>) => ACTIVE.has(imp.status)

/** Importación (se consulta cada 1,5 s mientras está en cola o en proceso). */
export const importQuery = (id: string) =>
  queryOptions({
    queryKey: importKeys.detail(id),
    queryFn: ({ signal }) => api.get(`/v1/imports/${id}`, { schema: dataImportSchema, signal }),
    refetchInterval: (q) => (q.state.data && isActive(q.state.data) ? 1500 : false),
  })

/** Importaciones recientes de una entidad (historial del asistente). */
export const recentImportsQuery = (entity: ImportEntity) =>
  queryOptions({
    queryKey: importKeys.list(entity),
    queryFn: ({ signal }) =>
      api.get('/v1/imports', {
        query: { entity, pageSize: 5 },
        schema: paginatedSchema(dataImportSchema),
        signal,
      }),
    select: (d) => d.items,
  })

export function useUploadImport() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ entity, file }: { entity: ImportEntity; file: File }) => {
      const form = new FormData()
      form.set('entity', entity)
      form.set('file', file)
      return api.post('/v1/imports', form, { schema: dataImportSchema })
    },
    onSuccess: (imp) => {
      qc.setQueryData(importKeys.detail(imp.id), imp)
      void qc.invalidateQueries({ queryKey: importKeys.list(imp.entity) })
    },
  })
}

export function usePreviewImport(id: string) {
  return useMutation({
    mutationFn: (mapping: ImportMapping) =>
      api.post(`/v1/imports/${id}/preview`, { mapping }, { schema: importPreviewSchema }),
  })
}

export function useConfirmImport(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ImportConfirmInput) =>
      api.post(`/v1/imports/${id}/confirm`, input, { schema: dataImportSchema }),
    onSuccess: (imp) => {
      qc.setQueryData(importKeys.detail(imp.id), imp)
      void qc.invalidateQueries({ queryKey: importKeys.list(imp.entity) })
    },
  })
}

export function useCancelImport(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.post(`/v1/imports/${id}/cancel`, {}, { schema: dataImportSchema }),
    onSuccess: (imp) => {
      qc.setQueryData(importKeys.detail(imp.id), imp)
      void qc.invalidateQueries({ queryKey: importKeys.list(imp.entity) })
    },
  })
}

/** Tras terminar: los listados de la entidad se recargan. */
export function useRefreshEntity() {
  const qc = useQueryClient()
  return (entity: ImportEntity) => {
    const keys = {
      properties: queryKeys.properties,
      owners: queryKeys.owners,
      leads: queryKeys.leads,
    }
    void qc.invalidateQueries({ queryKey: keys[entity].all })
  }
}

export const templatePath = (entity: ImportEntity, format: ImportFormat) =>
  `/v1/imports/templates/${entity}?format=${format}`
export const rejectionsPath = (id: string) => `/v1/imports/${id}/rejections`

/** Descarga un archivo de la API con la sesión (plantillas, CSV de rechazados). */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(buildUrl(path), { credentials: 'include' })
  if (!res.ok)
    throw new ApiError(res.status, `HTTP_${res.status}`, 'No se pudo descargar el archivo')
  const name =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
