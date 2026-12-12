import type { DemandGroup, DemandReport } from '@inmobiliaria/contracts'
import { and, desc, gte, lte } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { assistantPropertySearches } from '../../db/schema'
import type { Scope } from '../../lib/scope'
import { groupDemand, type SearchRow } from './demand-group'
import { readSettings } from './settings'

/*
 * Reporte de demanda insatisfecha: búsquedas del Empleado IA (`assistant_property_searches`,
 * ver `search-log.ts`) con pocos o ningún resultado en los últimos N días, agrupadas de forma
 * determinista (`demand-group.ts`). Con la RLS de la sesión: cada inmobiliaria ve solo lo suyo.
 */

/** Tope de filas leídas por reporte (las más recientes): suficiente para agrupar y acotado. */
const MAX_ROWS = 5000

export async function queryDemand(
  tx: Tx,
  p: { now: Date; days: number; fewResultsMax: number; limit?: number },
): Promise<{ totalSearches: number; groups: DemandGroup[] }> {
  const from = new Date(p.now.getTime() - p.days * 86_400_000)
  const rows = await tx
    .select({
      conversationId: assistantPropertySearches.conversationId,
      operationType: assistantPropertySearches.operationType,
      propertyType: assistantPropertySearches.propertyType,
      city: assistantPropertySearches.city,
      zone: assistantPropertySearches.zone,
      bedroomsMin: assistantPropertySearches.bedroomsMin,
      priceMax: assistantPropertySearches.priceMax,
      resultTotal: assistantPropertySearches.resultTotal,
      createdAt: assistantPropertySearches.createdAt,
    })
    .from(assistantPropertySearches)
    .where(
      and(
        gte(assistantPropertySearches.createdAt, from),
        lte(assistantPropertySearches.resultTotal, p.fewResultsMax),
      ),
    )
    .orderBy(desc(assistantPropertySearches.createdAt))
    .limit(MAX_ROWS)
  const parsed: SearchRow[] = rows.map((r) => ({
    ...r,
    priceMax: r.priceMax === null ? null : Number(r.priceMax),
  }))
  return {
    totalSearches: parsed.length,
    groups: groupDemand(parsed, p.fewResultsMax, p.limit),
  }
}

export async function demandReport(scope: Scope, days: number, now: Date): Promise<DemandReport> {
  return scope.db.read(async (tx) => {
    const settings = await readSettings(tx, scope.auth.tenant.id)
    const fewResultsMax = settings.demand.fewResultsMax
    const { totalSearches, groups } = await queryDemand(tx, { now, days, fewResultsMax })
    return { days, fewResultsMax, totalSearches, groups }
  })
}
