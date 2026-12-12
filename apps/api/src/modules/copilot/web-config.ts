import {
  type CopilotWebConfig,
  type CopilotWebState,
  copilotWebConfigSchema,
  defaultCopilotWebConfig,
} from '@inmobiliaria/contracts'
import { and, eq, gte, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { aiUsageTurns, messageFormats } from '../../db/schema'
import { audit } from '../../lib/audit'
import type { Scope } from '../../lib/scope'
import type { PipelineDeps } from '../messaging/pipeline/shared'

/*
 * «Búsqueda en internet» del copiloto (Configuración › Notificaciones › Copiloto del equipo):
 * interruptor (apagado por defecto) y tope diario de la inmobiliaria, en `message_formats`
 * (kind `copilot_web`, RLS, solo admins), auditado. Sin fila = apagado y valores por defecto.
 * El USO de 24 h se cuenta en `ai_usage_turns` (fuente `copilot`, herramienta `web_search`): cada
 * búsqueda que llegó a la IA deja allí su fila con el consumo (no hace falta otra tabla).
 */

const KIND = 'copilot_web'
export const WEB_TOOL = 'web_search'
const DAY_MS = 24 * 3_600_000

const parse = (raw: unknown): CopilotWebConfig => {
  const r = copilotWebConfigSchema.safeParse(raw ?? {})
  return r.success ? r.data : defaultCopilotWebConfig()
}

async function readRow(tx: Tx, tenantId: string) {
  const [row] = await tx
    .select({ config: messageFormats.config, updatedAt: messageFormats.updatedAt })
    .from(messageFormats)
    .where(and(eq(messageFormats.tenantId, tenantId), eq(messageFormats.kind, KIND)))
  return row ?? null
}

const usedSince = (tx: Tx, tenantId: string, since: Date) =>
  tx
    .select({ n: sql<number>`count(*)::int` })
    .from(aiUsageTurns)
    .where(
      and(
        eq(aiUsageTurns.tenantId, tenantId),
        eq(aiUsageTurns.source, 'copilot'),
        sql`${aiUsageTurns.tools} @> array[${WEB_TOOL}]::text[]`,
        gte(aiUsageTurns.occurredAt, since),
      ),
    )

/** Configuración para el copiloto (sistema; sin fila o inválida = apagado). */
export async function loadWebConfig(
  deps: Pick<PipelineDeps, 'data'>,
  tenantId: string,
): Promise<CopilotWebConfig> {
  const row = await deps.data.withSystem((tx) => readRow(tx, tenantId), { readOnly: true })
  return parse(row?.config)
}

/** Búsquedas de la inmobiliaria en las últimas 24 h (las que llegaron a la IA). */
export async function webSearchesUsed(
  deps: Pick<PipelineDeps, 'data'>,
  a: { tenantId: string; now: Date },
): Promise<number> {
  const since = new Date(a.now.getTime() - DAY_MS)
  const [row] = await deps.data.withSystem((tx) => usedSince(tx, a.tenantId, since), {
    readOnly: true,
  })
  return row?.n ?? 0
}

export async function getWebState(
  scope: Scope,
  o: { now: Date; service: boolean },
): Promise<CopilotWebState> {
  const tenantId = scope.auth.tenant.id
  return scope.db.read(async (tx) => {
    const row = await readRow(tx, tenantId)
    const [used] = await usedSince(tx, tenantId, new Date(o.now.getTime() - DAY_MS))
    return {
      config: parse(row?.config),
      updatedAt: row?.updatedAt.toISOString() ?? null,
      usedToday: used?.n ?? 0,
      service: o.service,
    }
  })
}

export async function putWebConfig(
  scope: Scope,
  input: CopilotWebConfig,
  o: { now: Date; service: boolean },
): Promise<CopilotWebState> {
  const tenantId = scope.auth.tenant.id
  await scope.db.run(async (tx) => {
    const before = await readRow(tx, tenantId)
    const prev = parse(before?.config)
    await tx
      .insert(messageFormats)
      .values({ tenantId, kind: KIND, config: input })
      .onConflictDoUpdate({
        target: [messageFormats.tenantId, messageFormats.kind],
        set: { config: input },
      })
    const diff: Record<string, unknown> = { first_save: !before }
    for (const k of Object.keys(input) as (keyof CopilotWebConfig)[]) {
      if (prev[k] !== input[k]) diff[k] = { from: prev[k], to: input[k] }
    }
    await audit(tx, scope, {
      action: 'copilot.web_updated',
      entity: 'message_formats',
      entityId: tenantId,
      diff,
    })
  })
  return getWebState(scope, o)
}
