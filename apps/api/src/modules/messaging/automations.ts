import {
  type AutomationConfigs,
  type AutomationType,
  automationConfigSchemas,
  DEFAULT_AUTOMATIONS,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { tenantAutomations } from '../../db/schema'

/** Configuración efectiva de una automatización (fila del tenant o valores por defecto). */
export async function automationFor<K extends AutomationType>(
  tx: Tx,
  tenantId: string,
  type: K,
): Promise<{ enabled: boolean; config: AutomationConfigs[K] }> {
  const [row] = await tx
    .select()
    .from(tenantAutomations)
    .where(and(eq(tenantAutomations.tenantId, tenantId), eq(tenantAutomations.type, type)))
  const def = DEFAULT_AUTOMATIONS[type]
  if (!row) return { enabled: def.enabled, config: def.config }
  const parsed = automationConfigSchemas[type].safeParse(row.config ?? {})
  return {
    enabled: row.enabled,
    config: (parsed.success ? parsed.data : def.config) as AutomationConfigs[K],
  }
}

/** Tenants con la automatización habilitada y su configuración (para los jobs de cron). */
export async function enabledTenants<K extends AutomationType>(
  tx: Tx,
  type: K,
): Promise<{ tenantId: string; config: AutomationConfigs[K] }[]> {
  const rows = await tx
    .select()
    .from(tenantAutomations)
    .where(and(eq(tenantAutomations.type, type), eq(tenantAutomations.enabled, true)))
  return rows.map((r) => {
    const parsed = automationConfigSchemas[type].safeParse(r.config ?? {})
    return {
      tenantId: r.tenantId,
      config: (parsed.success
        ? parsed.data
        : DEFAULT_AUTOMATIONS[type].config) as AutomationConfigs[K],
    }
  })
}
