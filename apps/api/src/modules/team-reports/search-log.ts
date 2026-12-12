import type { AppDeps } from '../../context'
import { assistantPropertySearches } from '../../db/schema'
import { botCtx } from '../messaging/store'
import type { TurnScope } from '../messaging/turn-token'

/*
 * Registro mínimo de las búsquedas de propiedades del Empleado IA (`/search-properties` de
 * la pasarela) para el reporte de demanda insatisfecha. Solo los CRITERIOS estructurados, el total
 * de resultados y la conversación: nada del texto libre (`text`) ni datos personales. Solo turnos
 * reales (`live`): el chat de prueba no cuenta; solo la primera página (pedir «más» no es otra
 * búsqueda). Nunca hace fallar la búsqueda: un error queda en el registro de la API.
 */

export interface SearchCriteria {
  operation_type?: string
  property_type?: string
  city?: string
  zone?: string
  bedrooms_min?: number
  price_min?: number
  price_max?: number
}

const clip = (v: string | undefined) => {
  const s = v?.trim()
  return s ? s.slice(0, 120) : null
}

const money = (v: number | undefined) =>
  v !== undefined && Number.isFinite(v) && v > 0 && v < 1e13 ? v.toFixed(2) : null

export async function recordAssistantSearch(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  turn: TurnScope | null,
  p: { tenantId: string; filters: SearchCriteria; offset: number; total: number },
): Promise<void> {
  if (turn?.mode !== 'live' || p.offset > 0) return
  const f = p.filters
  try {
    await deps.data.withTenant(botCtx(p.tenantId), (tx) =>
      tx.insert(assistantPropertySearches).values({
        tenantId: p.tenantId,
        conversationId: turn.conversationId,
        operationType:
          f.operation_type === 'sale' || f.operation_type === 'rent' ? f.operation_type : null,
        propertyType: f.property_type ?? null,
        city: clip(f.city),
        zone: clip(f.zone),
        bedroomsMin: f.bedrooms_min !== undefined && f.bedrooms_min > 0 ? f.bedrooms_min : null,
        priceMin: money(f.price_min),
        priceMax: money(f.price_max),
        resultTotal: Math.max(0, Math.trunc(p.total)),
      }),
    )
  } catch (err) {
    deps.logger.warn(
      { err, tenantId: p.tenantId },
      'no se pudo registrar la búsqueda del asistente',
    )
  }
}
