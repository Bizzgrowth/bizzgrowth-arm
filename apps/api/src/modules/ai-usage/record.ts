import type { AiUsageOutcome, AiUsageSource } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { aiUsageMonthly, aiUsageTurns } from '../../db/schema'
import type { AgentUsage } from '../../integrations/ai/client'
import { localParts, safeTimezone } from '../appointments/rules'
import { addDailyUsage, cleanAttempts, dailyContributions } from './daily'

/*
 * Registro del consumo de la IA (ASISTENTE-CONFIGURABLE.md §12): la fila del turno en
 * `ai_usage_turns`, la suma del mes (zona horaria del tenant) en `ai_usage_monthly` y la del DÍA
 * por proveedor y modelo en `ai_usage_daily` (`daily.ts`), en UNA transacción del sistema (`app_admin`: `app_user` no puede escribir estas tablas). Nunca rompe
 * el turno: si falla, queda en el log y el cliente recibe su respuesta igual.
 */

export interface AiUsageEntry {
  tenantId: string
  source: AiUsageSource
  /** Lead y conversación REALES (nulos en el chat de prueba: los suyos son ficticios). */
  leadId: string | null
  conversationId: string | null
  version: { id: string | null; number: number | null; mode: string } | null
  usage: AgentUsage | null
  tools: string[]
  /** Duración medida por la API (la de la IA, si la trae, manda). */
  durationMs: number
  outcome: AiUsageOutcome
  timezone: string
  occurredAt: Date
}

const int = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), 2_000_000_000) : 0

/** Primer día del mes (`AAAA-MM-01`) de un instante en la zona del tenant. */
export function usagePeriod(at: Date, timezone: string): string {
  return `${localParts(at, safeTimezone(timezone)).ymd.slice(0, 7)}-01`
}

export async function recordAiUsage(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  e: AiUsageEntry,
): Promise<void> {
  const u = e.usage
  const row = {
    tokensIn: int(u?.tokens_in),
    tokensOut: int(u?.tokens_out),
    tokensThought: int(u?.tokens_thought),
    tokensCached: int(u?.tokens_cached),
    rounds: Math.min(int(u?.rounds), 32_000),
    toolCalls: Math.min(int(u?.tool_calls) || e.tools.length, 32_000),
    durationMs: int(u?.duration_ms) || int(e.durationMs),
    deadlineHit: u?.deadline_hit === true,
  }
  const model = (u?.model ?? '').slice(0, 100)
  const provider = (u?.provider ?? '').slice(0, 40)
  const attempts = cleanAttempts(u?.attempts)
  const daily = dailyContributions({ ...row, provider, model, attempts, outcome: e.outcome })
  try {
    await deps.data.withSystem(async (tx) => {
      await tx.insert(aiUsageTurns).values({
        tenantId: e.tenantId,
        occurredAt: e.occurredAt,
        source: e.source,
        leadId: e.leadId,
        conversationId: e.conversationId,
        configVersionId: e.version?.id ?? null,
        configVersionNumber: e.version?.number ?? null,
        configMode: e.version?.mode ?? null,
        model,
        provider,
        attempts,
        tools: e.tools.slice(0, 50).map((t) => t.slice(0, 60)),
        outcome: e.outcome,
        ...row,
      })
      const fallback = e.outcome === 'fallback' ? 1 : 0
      const timeout = e.outcome === 'timeout' ? 1 : 0
      const deadline = row.deadlineHit ? 1 : 0
      await tx
        .insert(aiUsageMonthly)
        .values({
          tenantId: e.tenantId,
          period: usagePeriod(e.occurredAt, e.timezone),
          source: e.source,
          model,
          turns: 1,
          tokensIn: row.tokensIn,
          tokensOut: row.tokensOut,
          tokensThought: row.tokensThought,
          tokensCached: row.tokensCached,
          toolCalls: row.toolCalls,
          fallbacks: fallback,
          timeouts: timeout,
          deadlineHits: deadline,
          durationMs: row.durationMs,
        })
        .onConflictDoUpdate({
          target: [
            aiUsageMonthly.tenantId,
            aiUsageMonthly.period,
            aiUsageMonthly.source,
            aiUsageMonthly.model,
          ],
          set: {
            turns: sql`${aiUsageMonthly.turns} + 1`,
            tokensIn: sql`${aiUsageMonthly.tokensIn} + ${row.tokensIn}`,
            tokensOut: sql`${aiUsageMonthly.tokensOut} + ${row.tokensOut}`,
            tokensThought: sql`${aiUsageMonthly.tokensThought} + ${row.tokensThought}`,
            tokensCached: sql`${aiUsageMonthly.tokensCached} + ${row.tokensCached}`,
            toolCalls: sql`${aiUsageMonthly.toolCalls} + ${row.toolCalls}`,
            fallbacks: sql`${aiUsageMonthly.fallbacks} + ${fallback}`,
            timeouts: sql`${aiUsageMonthly.timeouts} + ${timeout}`,
            deadlineHits: sql`${aiUsageMonthly.deadlineHits} + ${deadline}`,
            durationMs: sql`${aiUsageMonthly.durationMs} + ${row.durationMs}`,
            updatedAt: sql`now()`,
          },
        })
      await addDailyUsage(tx, {
        tenantId: e.tenantId,
        day: localParts(e.occurredAt, safeTimezone(e.timezone)).ymd,
        source: e.source,
        contributions: daily,
      })
    })
  } catch (err) {
    deps.logger.warn(
      { err, tenantId: e.tenantId, source: e.source },
      'no se pudo registrar el consumo de la IA',
    )
  }
}
