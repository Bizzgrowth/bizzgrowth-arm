import {
  type ProcessLog,
  type ProcessLogQuery,
  type TestRun,
  type ToolHealth,
  testRunSchema,
} from '@inmobiliaria/contracts'
import { and, desc, eq, gte, ilike, lte, type SQL, sql } from 'drizzle-orm'
import pkg from '../../../package.json' with { type: 'json' }
import type { AppDeps } from '../../context'
import {
  monitorProcessLogs,
  monitorTestRuns,
  outboxEvents,
  pendingMessages,
  whatsappChannels,
} from '../../db/schema'
import type { Scope } from '../../lib/scope'
import { aiHealth } from '../dashboard/ai-client'
import { iso } from '../properties/mappers'
import { escapeLike } from '../properties/repo'

/*
 * Monitor (solo admin). SIEMPRE limitado al tenant de la sesión (v1 leía los logs de todos):
 * RLS de `monitor_process_logs`, `monitor_test_runs` y `pending_messages` = admins del tenant.
 * El outbox no es legible por app_user: se consulta como sistema filtrando por tenant.
 */

export type MonitorDeps = Pick<AppDeps, 'env' | 'data' | 'ping'>

/** Versión de la API (solo para administradores: `/health` es público y no la expone). */
const API_VERSION = pkg.version

export async function processLogs(
  scope: Scope,
  q: ProcessLogQuery,
): Promise<{ items: ProcessLog[]; hasMore: boolean }> {
  const conds: (SQL | undefined)[] = [
    q.phone
      ? ilike(monitorProcessLogs.phone, `%${escapeLike(q.phone.replace(/[\s()-]/g, ''))}%`)
      : undefined,
    q.step ? eq(monitorProcessLogs.step, q.step) : undefined,
    q.status ? eq(monitorProcessLogs.status, q.status) : undefined,
    q.from ? gte(monitorProcessLogs.loggedAt, new Date(q.from)) : undefined,
    q.to ? lte(monitorProcessLogs.loggedAt, new Date(q.to)) : undefined,
  ]
  const rows = await scope.db.read((tx) =>
    tx
      .select()
      .from(monitorProcessLogs)
      .where(and(...conds.filter((c): c is SQL => c !== undefined)))
      .orderBy(desc(monitorProcessLogs.loggedAt), desc(monitorProcessLogs.id))
      .limit(q.limit + 1)
      .offset((q.page - 1) * q.limit),
  )
  return {
    hasMore: rows.length > q.limit,
    items: rows.slice(0, q.limit).map((r) => ({
      id: r.id,
      loggedAt: r.loggedAt.toISOString(),
      phone: r.phone,
      leadId: r.leadId,
      whatsappMsgId: r.whatsappMsgId,
      step: r.step,
      status: r.status,
      durationMs: r.durationMs,
      details: r.details ?? null,
    })),
  }
}

/** Columnas de texto libre → valor del contrato o null (nunca se emite un valor sin contrato). */
function oneOf<T extends string>(value: string | null, options: readonly T[]): T | null {
  return value !== null && (options as readonly string[]).includes(value) ? (value as T) : null
}

export async function testRuns(scope: Scope, limit: number): Promise<{ items: TestRun[] }> {
  const rows = await scope.db.read((tx) =>
    tx
      .select()
      .from(monitorTestRuns)
      .orderBy(desc(monitorTestRuns.startedAt), desc(monitorTestRuns.id))
      .limit(limit),
  )
  return {
    items: rows.map((r) => ({
      id: r.id,
      startedAt: r.startedAt.toISOString(),
      completedAt: iso(r.completedAt),
      status: oneOf(r.status, testRunSchema.shape.status.unwrap().options),
      triggeredBy: oneOf(r.triggeredBy, testRunSchema.shape.triggeredBy.unwrap().options),
      totalTests: r.totalTests,
      passedTests: r.passedTests,
      failedTests: r.failedTests,
      durationMs: r.durationMs,
      results: r.results ?? null,
    })),
  }
}

async function dbCheck(deps: MonitorDeps) {
  const started = performance.now()
  try {
    await deps.ping()
    return { ok: true, latencyMs: Math.round((performance.now() - started) * 10) / 10 }
  } catch {
    return { ok: false, latencyMs: null }
  }
}

export async function toolHealth(deps: MonitorDeps, scope: Scope): Promise<ToolHealth> {
  const tenantId = scope.auth.tenant.id
  const [db, ai] = await Promise.all([dbCheck(deps), aiHealth(deps.env)])
  if (!db.ok) {
    return {
      status: 'down',
      apiVersion: API_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      pendingCount: 0,
      ai,
      db,
      pendingByStatus: {},
      outbox: { backlog: 0, oldestAt: null, failing: 0 },
      whatsappChannels: { total: 0, byStatus: {} },
      tools: [],
    }
  }
  const tenantData = await scope.db.read(async (tx) => {
    const pending = await tx
      .select({ status: pendingMessages.status, n: sql<number>`count(*)::int` })
      .from(pendingMessages)
      .groupBy(pendingMessages.status)
    const channels = await tx
      .select({ status: whatsappChannels.status, n: sql<number>`count(*)::int` })
      .from(whatsappChannels)
      .groupBy(whatsappChannels.status)
    // Herramientas = pasos del pipeline de las últimas 24 h.
    const tools = await tx.execute<{
      tool: string
      total: number
      ok: number
      errors: number
      avg_ms: number | null
      last_error: string | null
      last_at: Date | string | null
    }>(sql`
      select step as tool,
             count(*)::int as total,
             count(*) filter (where status = 'ok')::int as ok,
             count(*) filter (where status = 'error')::int as errors,
             round(avg(duration_ms)::numeric, 1)::float8 as avg_ms,
             (array_agg(coalesce(details->>'error', details->>'message') order by logged_at desc)
                filter (where status = 'error'))[1] as last_error,
             max(logged_at) as last_at
      from ${monitorProcessLogs}
      where logged_at >= now() - interval '24 hours' and step is not null
      group by step
      order by step`)
    return { pending, channels, tools: [...tools] }
  })
  const outbox = await deps.data.withSystem(
    async (tx) => {
      const [row] = await tx
        .select({
          backlog: sql<number>`count(*) filter (where ${outboxEvents.processedAt} is null)::int`,
          failing: sql<number>`count(*) filter (where ${outboxEvents.processedAt} is null and ${outboxEvents.attempts} > 0)::int`,
          oldest: sql<
            Date | string | null
          >`min(${outboxEvents.createdAt}) filter (where ${outboxEvents.processedAt} is null)`,
        })
        .from(outboxEvents)
        .where(eq(outboxEvents.tenantId, tenantId))
      return row
    },
    { readOnly: true },
  )

  const pendingByStatus = Object.fromEntries(tenantData.pending.map((p) => [p.status, p.n]))
  const channelsByStatus = Object.fromEntries(tenantData.channels.map((c) => [c.status, c.n]))
  const pendingCount = (pendingByStatus.pending ?? 0) + (pendingByStatus.retrying ?? 0)
  const outboxSummary = {
    backlog: outbox?.backlog ?? 0,
    failing: outbox?.failing ?? 0,
    oldestAt: outbox?.oldest ? new Date(outbox.oldest).toISOString() : null,
  }
  const degraded =
    !ai.reachable ||
    outboxSummary.failing > 0 ||
    (pendingByStatus.dead ?? 0) > 0 ||
    (channelsByStatus.error ?? 0) > 0
  return {
    status: degraded ? 'degraded' : 'ok',
    apiVersion: API_VERSION,
    uptimeSeconds: Math.round(process.uptime()),
    pendingCount,
    ai,
    db,
    pendingByStatus,
    outbox: outboxSummary,
    whatsappChannels: {
      total: tenantData.channels.reduce((n, c) => n + c.n, 0),
      byStatus: channelsByStatus,
    },
    tools: tenantData.tools.map((r) => ({
      tool: r.tool,
      totalCalls: r.total,
      successCount: r.ok,
      errorCount: r.errors,
      avgDurationMs: r.avg_ms === null ? null : Number(r.avg_ms),
      lastError: r.last_error,
      lastCalledAt: r.last_at ? new Date(r.last_at).toISOString() : null,
    })),
  }
}
