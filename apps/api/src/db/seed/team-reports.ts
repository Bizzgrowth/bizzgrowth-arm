import { TEAM_REPORT_DEFAULTS } from '@inmobiliaria/contracts'
import {
  assistantPropertySearches,
  leadSignals,
  teamReportSends,
  teamReportSettings,
} from '../schema'
import { at, type SeedCtx } from './context'

/**
 * avisos al equipo de ejemplo para los dos tenants (las pruebas de RLS exigen
 * filas de ambos en cada tabla de tenant). Configuración APAGADA (los valores por defecto), un
 * resumen diario ya enviado hace una semana, dos búsquedas del Empleado IA sin resultados (demanda
 * insatisfecha de ejemplo) y una señal de financiación de un lead. Idempotente.
 */
export async function seedTeamReports(ctx: SeedCtx, leadIds: string[]) {
  const { tx, id, tenantId, base, t } = ctx
  await tx
    .insert(teamReportSettings)
    .values({ tenantId, config: TEAM_REPORT_DEFAULTS })
    .onConflictDoNothing()
  await tx
    .insert(teamReportSends)
    .values({
      id: id('team-report:daily:example'),
      tenantId,
      kind: 'daily',
      subjectKey: at(base, -7).toISOString().slice(0, 10),
      sentAt: at(base, -7),
      details: { sent: 1 },
    })
    .onConflictDoNothing()
  for (const i of [1, 2]) {
    await tx
      .insert(assistantPropertySearches)
      .values({
        id: id(`assistant-search:${i}`),
        tenantId,
        conversationId: id(`conversation:${i}`),
        operationType: 'sale',
        propertyType: 'apartment',
        city: t.city,
        bedroomsMin: 3,
        priceMax: '350000000',
        resultTotal: 0,
        createdAt: at(base, -i),
      })
      .onConflictDoNothing()
  }
  const leadId = leadIds[4]
  if (!leadId) return
  await tx
    .insert(leadSignals)
    .values({
      id: id('lead-signal:financing'),
      tenantId,
      leadId,
      signal: 'financing',
      createdAt: at(base, -2),
    })
    .onConflictDoNothing()
}
