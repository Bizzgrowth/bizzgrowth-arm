import type { TeamReportSettings } from '@inmobiliaria/contracts'
import { and, eq, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { teamReportSettings, tenants } from '../../db/schema'
import { safeTimezone } from '../appointments/rules'
import { parseSettings } from './settings'

/**
 * Inmobiliarias ACTIVAS con un bloque encendido (`daily` o `hotLead`), con su configuración y
 * zona horaria. Lo leen los trabajos programados como sistema (una consulta por pasada).
 */
export async function tenantsWith(
  deps: Pick<AppDeps, 'data'>,
  block: 'daily' | 'hotLead',
): Promise<{ tenantId: string; settings: TeamReportSettings; timeZone: string }[]> {
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({
          tenantId: teamReportSettings.tenantId,
          config: teamReportSettings.config,
          tz: sql<string | null>`${tenants.settings}->>'timezone'`,
        })
        .from(teamReportSettings)
        .innerJoin(tenants, eq(tenants.id, teamReportSettings.tenantId))
        .where(
          and(
            eq(tenants.status, 'active'),
            sql`(${teamReportSettings.config} -> ${block} ->> 'enabled') = 'true'`,
          ),
        ),
    { readOnly: true },
  )
  return rows.map((r) => ({
    tenantId: r.tenantId,
    settings: parseSettings(r.config),
    timeZone: safeTimezone(r.tz),
  }))
}
