import type { AssistantLegacyInput, PaginationQuery } from '@inmobiliaria/contracts'
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  assistantConfigs,
  assistantConfigVersions,
  tenantAutomations,
  tenants,
  users,
} from '../../db/schema'

/*
 * Repositorio del asistente configurable. RLS: solo el administrador del tenant lee y
 * escribe `assistant_configs` y lee/crea `assistant_config_versions` (inmutables: no hay UPDATE
 * ni DELETE de versiones en este archivo, y la base los rechaza). Todo filtra además por tenant.
 */

export type ConfigRow = typeof assistantConfigs.$inferSelect
export type VersionRow = typeof assistantConfigVersions.$inferSelect

export async function findConfig(
  tx: Tx,
  tenantId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<ConfigRow | null> {
  const q = tx.select().from(assistantConfigs).where(eq(assistantConfigs.tenantId, tenantId))
  const [row] = await (opts.forUpdate ? q.for('update') : q).limit(1)
  return row ?? null
}

/** Crea la fila si no existe (dos primeras visitas a la vez: una gana, la otra no hace nada). */
export async function insertConfigIfMissing(
  tx: Tx,
  values: typeof assistantConfigs.$inferInsert,
): Promise<boolean> {
  const rows = await tx
    .insert(assistantConfigs)
    .values(values)
    .onConflictDoNothing({ target: assistantConfigs.tenantId })
    .returning({ tenantId: assistantConfigs.tenantId })
  return rows.length > 0
}

export async function updateConfig(
  tx: Tx,
  tenantId: string,
  values: Partial<Omit<typeof assistantConfigs.$inferInsert, 'tenantId'>>,
): Promise<ConfigRow> {
  const [row] = await tx
    .update(assistantConfigs)
    .set(values)
    .where(eq(assistantConfigs.tenantId, tenantId))
    .returning()
  if (!row) throw new Error('assistant_configs: fila no encontrada al actualizar')
  return row
}

export async function insertVersion(
  tx: Tx,
  values: typeof assistantConfigVersions.$inferInsert,
): Promise<VersionRow> {
  const [row] = await tx.insert(assistantConfigVersions).values(values).returning()
  if (!row) throw new Error('assistant_config_versions: no se insertó la versión')
  return row
}

/** Siguiente número de versión (la fila de `assistant_configs` ya está bloqueada: sin carreras). */
export async function nextVersionNumber(tx: Tx, tenantId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(${assistantConfigVersions.number}), 0)::int` })
    .from(assistantConfigVersions)
    .where(eq(assistantConfigVersions.tenantId, tenantId))
  return (row?.n ?? 0) + 1
}

export async function findVersion(
  tx: Tx,
  tenantId: string,
  id: string,
): Promise<VersionRow | null> {
  const [row] = await tx
    .select()
    .from(assistantConfigVersions)
    .where(and(eq(assistantConfigVersions.tenantId, tenantId), eq(assistantConfigVersions.id, id)))
    .limit(1)
  return row ?? null
}

/** Versión anterior a `number` (para el diff por defecto). */
export async function findPreviousVersion(
  tx: Tx,
  tenantId: string,
  number: number,
): Promise<VersionRow | null> {
  const [row] = await tx
    .select()
    .from(assistantConfigVersions)
    .where(
      and(
        eq(assistantConfigVersions.tenantId, tenantId),
        sql`${assistantConfigVersions.number} < ${number}`,
      ),
    )
    .orderBy(desc(assistantConfigVersions.number))
    .limit(1)
  return row ?? null
}

export async function listVersions(
  tx: Tx,
  tenantId: string,
  q: PaginationQuery,
): Promise<{ rows: VersionRow[]; total: number }> {
  const where = eq(assistantConfigVersions.tenantId, tenantId)
  const [rows, [totalRow]] = await Promise.all([
    tx
      .select()
      .from(assistantConfigVersions)
      .where(where)
      .orderBy(desc(assistantConfigVersions.number))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(assistantConfigVersions).where(where),
  ])
  return { rows, total: totalRow?.n ?? 0 }
}

/** Número de cada versión por id (para "restaurada de la vN"). */
export async function versionNumbers(
  tx: Tx,
  tenantId: string,
  ids: string[],
): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = await tx
    .select({ id: assistantConfigVersions.id, number: assistantConfigVersions.number })
    .from(assistantConfigVersions)
    .where(
      and(eq(assistantConfigVersions.tenantId, tenantId), inArray(assistantConfigVersions.id, ids)),
    )
  return new Map(rows.map((r) => [r.id, r.number]))
}

/** Nombres de los usuarios autores (los borrados no aparecen: su id quedó en NULL). */
export async function userNames(
  tx: Tx,
  tenantId: string,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((v): v is string => v !== null))]
  if (list.length === 0) return new Map()
  const rows = await tx
    .select({ id: users.id, fullName: users.fullName })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, list)))
  return new Map(rows.map((r) => [r.id, r.fullName]))
}

/** Configuración anterior del tenant (para la siembra de la v1). */
export async function legacyData(tx: Tx, tenantId: string): Promise<AssistantLegacyInput> {
  const [t] = await tx
    .select({
      botPrompt: tenants.botPrompt,
      greeting: sql<unknown>`${tenants.settings} -> 'bot_greeting'`,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  const [r] = await tx
    .select({ enabled: tenantAutomations.enabled, config: tenantAutomations.config })
    .from(tenantAutomations)
    .where(and(eq(tenantAutomations.tenantId, tenantId), eq(tenantAutomations.type, 'reminders')))
    .limit(1)
  return {
    botPrompt: t?.botPrompt ?? null,
    botGreeting: typeof t?.greeting === 'string' ? t.greeting : null,
    reminders: r
      ? {
          enabled: r.enabled,
          config:
            r.config && typeof r.config === 'object' && !Array.isArray(r.config)
              ? (r.config as Record<string, unknown>)
              : {},
        }
      : null,
  }
}
