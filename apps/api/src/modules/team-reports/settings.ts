import {
  TEAM_REPORT_DEFAULTS,
  type TeamReportSettings,
  type TeamReportSettingsInput,
  type TeamReportsView,
  teamReportSettingsSchema,
} from '@inmobiliaria/contracts'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { aiAlertTargets, teamReportSends, teamReportSettings, tenants } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { safeTimezone } from '../appointments/rules'

/*
 * Configuración de los avisos al equipo (Configuración › Notificaciones, solo el
 * admin). Sin fila = todo apagado (`TEAM_REPORT_DEFAULTS`). Lo guardado se valida con el esquema
 * de contracts al leer (un documento viejo o dañado vuelve a los valores por defecto clave por
 * clave) y al escribir. Los destinatarios son ids de los destinos del equipo de ESTA inmobiliaria:
 * uno ajeno o inexistente se rechaza con el mismo error (no revela que existe).
 */

/** Lee la configuración (cualquier transacción: RLS de la sesión o sistema). */
export async function readSettings(tx: Tx, tenantId: string): Promise<TeamReportSettings> {
  const [row] = await tx
    .select({ config: teamReportSettings.config })
    .from(teamReportSettings)
    .where(eq(teamReportSettings.tenantId, tenantId))
  return parseSettings(row?.config)
}

export function parseSettings(raw: unknown): TeamReportSettings {
  const parsed = teamReportSettingsSchema.safeParse(raw ?? {})
  if (parsed.success) return parsed.data
  // Por bloque: lo que sí es válido se conserva.
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const block = <K extends keyof TeamReportSettings>(k: K): TeamReportSettings[K] => {
    const one = teamReportSettingsSchema.shape[k].safeParse(obj[k])
    return (one.success ? one.data : TEAM_REPORT_DEFAULTS[k]) as TeamReportSettings[K]
  }
  return { daily: block('daily'), hotLead: block('hotLead'), demand: block('demand') }
}

async function view(tx: Tx, tenantId: string): Promise<TeamReportsView> {
  const [row] = await tx
    .select({ config: teamReportSettings.config, updatedAt: teamReportSettings.updatedAt })
    .from(teamReportSettings)
    .where(eq(teamReportSettings.tenantId, tenantId))
  const [t] = await tx
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
  const [last] = await tx
    .select({ sentAt: teamReportSends.sentAt })
    .from(teamReportSends)
    .where(and(eq(teamReportSends.tenantId, tenantId), eq(teamReportSends.kind, 'daily')))
    .orderBy(desc(teamReportSends.sentAt))
    .limit(1)
  return {
    settings: parseSettings(row?.config),
    timezone: safeTimezone((t?.settings as { timezone?: unknown } | null)?.timezone),
    lastDailyAt: last?.sentAt.toISOString() ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  }
}

export function getTeamReports(scope: Scope): Promise<TeamReportsView> {
  return scope.db.read((tx) => view(tx, scope.auth.tenant.id))
}

/** Los destinos elegidos existen y son de esta inmobiliaria (si no: 400, sin decir cuál existe). */
async function assertOwnTargets(tx: Tx, tenantId: string, ids: string[]) {
  const unique = [...new Set(ids)]
  if (!unique.length) return
  const rows = await tx
    .select({ id: aiAlertTargets.id })
    .from(aiAlertTargets)
    .where(and(eq(aiAlertTargets.tenantId, tenantId), inArray(aiAlertTargets.id, unique)))
  if (rows.length !== unique.length) {
    throw errors.badRequest('Uno de los destinos elegidos no existe: vuelve a elegirlos.')
  }
}

export function updateTeamReports(
  scope: Scope,
  input: TeamReportSettingsInput,
): Promise<TeamReportsView> {
  const tenantId = scope.auth.tenant.id
  const next = teamReportSettingsSchema.parse(input)
  next.daily.targetIds = [...new Set(next.daily.targetIds)]
  next.daily.days = [...new Set(next.daily.days)].sort()
  next.hotLead.targetIds = [...new Set(next.hotLead.targetIds)]
  if (next.daily.enabled && next.daily.targetIds.length === 0) {
    throw errors.badRequest('Elige al menos un destino para el resumen diario.')
  }
  if (next.daily.enabled && next.daily.days.length === 0) {
    throw errors.badRequest('Elige al menos un día para el resumen diario.')
  }
  return scope.db.run(async (tx) => {
    await assertOwnTargets(tx, tenantId, [...next.daily.targetIds, ...next.hotLead.targetIds])
    const before = await readSettings(tx, tenantId)
    await tx
      .insert(teamReportSettings)
      .values({ tenantId, config: next, updatedBy: scope.auth.userId })
      .onConflictDoUpdate({
        target: teamReportSettings.tenantId,
        set: { config: next, updatedBy: scope.auth.userId },
      })
    await audit(tx, scope, {
      action: 'team_reports.updated',
      entity: 'tenant',
      entityId: tenantId,
      diff: { before, after: next },
    })
    return view(tx, tenantId)
  })
}
