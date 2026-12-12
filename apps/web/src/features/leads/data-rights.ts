import {
  type DataRequest,
  type DataRequestCloseInput,
  type DataRequestCreateInput,
  type DataRequestExtendInput,
  dataRequestSchema,
  type LeadExport,
  type LeadSuppressResult,
  leadExportSchema,
  leadSuppressResultSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { leadKeys } from './queries'

/*
 * Derechos de los titulares (Ley 1581) en la ficha del lead: solicitudes (consultas y
 * reclamos con vencimiento en días hábiles), exportación de sus datos y supresión.
 * La API vuelve a validar cada permiso (leads:write, leads:export, leads:delete).
 */

export const leadDataRequestsQuery = (leadId: string) =>
  queryOptions({
    queryKey: [...leadKeys.detail(leadId), 'data-requests'] as const,
    queryFn: ({ signal }) =>
      api.get(`/v1/leads/${leadId}/data-requests`, {
        schema: z.object({ items: z.array(dataRequestSchema) }),
        signal,
      }),
    select: (d) => d.items,
  })

/** Tras un cambio: la lista, el detalle (leyenda) y los listados (badge) se refrescan. */
function useRefresh(leadId: string) {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: leadKeys.detail(leadId) })
    void qc.invalidateQueries({ queryKey: leadKeys.lists() })
  }
}

export function useCreateDataRequest(leadId: string) {
  const refresh = useRefresh(leadId)
  return useMutation({
    mutationFn: (input: DataRequestCreateInput) =>
      api.post(`/v1/leads/${leadId}/data-requests`, input, { schema: dataRequestSchema }),
    meta: { successMessage: 'Solicitud registrada' },
    onSuccess: refresh,
  })
}

export function useExtendDataRequest(leadId: string) {
  const refresh = useRefresh(leadId)
  return useMutation({
    mutationFn: ({ id, ...input }: DataRequestExtendInput & { id: string }) =>
      api.post(`/v1/data-requests/${id}/extend`, input, { schema: dataRequestSchema }),
    meta: { successMessage: 'Plazo prorrogado' },
    onSuccess: refresh,
  })
}

export function useCloseDataRequest(leadId: string) {
  const refresh = useRefresh(leadId)
  return useMutation({
    mutationFn: ({ id, ...input }: DataRequestCloseInput & { id: string }) =>
      api.post(`/v1/data-requests/${id}/close`, input, { schema: dataRequestSchema }),
    meta: { successMessage: 'Trámite cerrado' },
    onSuccess: refresh,
  })
}

export function useSuppressLead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (leadId: string): Promise<LeadSuppressResult> =>
      api.post(
        `/v1/leads/${leadId}/suppress`,
        { confirmation: 'SUPRIMIR' },
        { schema: leadSuppressResultSchema },
      ),
    meta: { successMessage: 'Datos del titular suprimidos' },
    onSuccess: (_d, leadId) => {
      qc.removeQueries({ queryKey: leadKeys.detail(leadId) })
      void qc.invalidateQueries({ queryKey: leadKeys.counts() })
      void qc.invalidateQueries({ queryKey: leadKeys.lists() })
    },
  })
}

/** Nombre del archivo: `datos-titular-daniela-cardenas-2026-11-10.json`. */
export function exportFileName(data: {
  lead: Pick<LeadExport['lead'], 'name' | 'phone' | 'id'>
  generatedAt: string
}): string {
  const who =
    (data.lead.name ?? data.lead.phone ?? data.lead.id)
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'titular'
  return `datos-titular-${who}-${data.generatedAt.slice(0, 10)}.json`
}

/** Descarga el JSON con todos los datos del titular (solo admin). */
export async function downloadLeadExport(leadId: string): Promise<void> {
  const data = await api.get(`/v1/leads/${leadId}/export`, { schema: leadExportSchema })
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = exportFileName(data)
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Texto del plazo: "Vence hoy", "Faltan 3 días hábiles", "Vencida hace 2 días hábiles". */
export function dueText(r: Pick<DataRequest, 'businessDaysLeft' | 'status'>): string {
  const n = r.businessDaysLeft
  if (r.status === 'closed' || n === null) return 'Cerrada'
  if (n === 0) return 'Vence hoy'
  if (n > 0)
    return `Falta${n === 1 ? '' : 'n'} ${n} día${n === 1 ? '' : 's'} hábil${n === 1 ? '' : 'es'}`
  const m = -n
  return `Vencida hace ${m} día${m === 1 ? '' : 's'} hábil${m === 1 ? '' : 'es'}`
}

/** Tono del plazo: rojo vencida/hoy, ámbar ≤ 3 días hábiles, neutro el resto. */
export function dueTone(r: Pick<DataRequest, 'businessDaysLeft' | 'status'>) {
  const n = r.businessDaysLeft
  if (r.status === 'closed' || n === null) return 'muted' as const
  if (n <= 0) return 'danger' as const
  if (n <= 3) return 'warning' as const
  return 'default' as const
}
