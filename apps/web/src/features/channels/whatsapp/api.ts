import {
  metaTemplatesStateSchema,
  numberDeleteResultSchema,
  routeStatusSchema,
  type WhatsappNumber,
  type WhatsappOverview,
  whatsappNumberSchema,
  whatsappOverviewSchema,
} from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { z } from 'zod'
import { settingsKeys } from '@/features/settings/keys'
import { ApiError, api, apiRequest } from '@/lib/api-client'

/*
 * Bandejas de WhatsApp: cada NÚMERO conectado es una bandeja con sus VÍAS (QR por
 * Evolution, API oficial de Meta, Twilio heredado). API en docs/arquitectura/API.md §12.2 y
 * contratos en packages/contracts/src/whatsapp-numbers.ts. Todas las claves cuelgan de
 * `settingsKeys.whatsapp.all` (['whatsapp']): invalidarla refresca canales, bandejas y estados.
 */

export const whatsappKeys = {
  all: settingsKeys.whatsapp.all,
  overview: () => [...settingsKeys.whatsapp.all, 'overview'] as const,
  numbers: (archived: boolean) => [...settingsKeys.whatsapp.all, 'numbers', { archived }] as const,
  routeStatus: (numberId: string, routeId: string) =>
    [...settingsKeys.whatsapp.all, 'route-status', numberId, routeId] as const,
  templates: (numberId: string, routeId: string) =>
    [...settingsKeys.whatsapp.all, 'templates', numberId, routeId] as const,
}

/** Sondeo del QR mientras vincula (además del SSE `whatsapp.status`). */
/** Mientras se genera el código: cada segundo (aparece apenas Evolution lo tiene). */
export const QR_POLL_FAST_MS = 1000
/** Con el código a la vista: cada 2,5 s (el escaneo se nota enseguida; el SSE además avisa). */
export const QR_POLL_MS = 2500

export const overviewQuery = queryOptions({
  queryKey: whatsappKeys.overview(),
  queryFn: ({ signal }) =>
    api.get('/v1/whatsapp/overview', { schema: whatsappOverviewSchema, signal }),
})

const numbersSchema = z.object({ items: z.array(whatsappNumberSchema) })

export const numbersQuery = (archived = false) =>
  queryOptions({
    queryKey: whatsappKeys.numbers(archived),
    queryFn: ({ signal }) =>
      api.get('/v1/whatsapp/numbers', {
        query: { archived: archived ? 'true' : 'false' },
        schema: numbersSchema,
        signal,
      }),
  })

export const routeStatusQuery = (numberId: string, routeId: string) =>
  queryOptions({
    queryKey: whatsappKeys.routeStatus(numberId, routeId),
    queryFn: ({ signal }) =>
      api.get(`/v1/whatsapp/numbers/${numberId}/routes/${routeId}/status`, {
        schema: routeStatusSchema,
        signal,
      }),
    staleTime: 0,
  })

export const templatesQuery = (numberId: string, routeId: string) =>
  queryOptions({
    queryKey: whatsappKeys.templates(numberId, routeId),
    queryFn: ({ signal }) =>
      api.get(`/v1/whatsapp/numbers/${numberId}/routes/${routeId}/templates`, {
        schema: metaTemplatesStateSchema,
        signal,
      }),
  })

/** BORRAR (bandeja o vía): la API exige la confirmación explícita `{ confirm: true }`. */
export function deleteConfirmed(path: string) {
  return apiRequest(path, {
    method: 'DELETE',
    body: { confirm: true },
    schema: numberDeleteResultSchema,
  })
}

export function setActiveRoute(numberId: string, routeId: string, disconnectOther = false) {
  return api.post(
    `/v1/whatsapp/numbers/${numberId}/active-route`,
    { routeId, disconnectOther },
    { schema: whatsappNumberSchema },
  )
}

/**
 * ¿Cabe una bandeja NUEVA por QR? La API reutiliza la bandeja provisional vacía (sin número, sin
 * vías conectadas y solo de Evolution, p. ej. la del registro) sin contarla otra vez.
 */
export function reusableProvisional(numbers: readonly WhatsappNumber[]) {
  return (
    numbers.find(
      (n) =>
        n.phoneE164 === null &&
        n.routes.every((r) => r.provider === 'evolution' && r.status !== 'connected'),
    ) ?? null
  )
}

export function hasFreeSlot(overview: WhatsappOverview) {
  return overview.numbersUsed < overview.numbersLimit
}

/** El 402 de la API: el límite de números depende del plan (sin precios). */
export function isPlanLimit(e: unknown) {
  return e instanceof ApiError && e.code === 'PLAN_LIMIT'
}

/** Motivo de un 409 (`details.reason`: `number_unavailable`, `number_mismatch`…). */
export function conflictReason(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.code !== 'CONFLICT') return null
  const d = e.details
  return d && typeof d === 'object' && 'reason' in d && typeof d.reason === 'string'
    ? d.reason
    : null
}
