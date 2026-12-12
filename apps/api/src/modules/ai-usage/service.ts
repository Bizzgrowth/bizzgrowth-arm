import {
  AI_USAGE_SOURCES,
  type AiUsageSource,
  type AssistantUsage,
  type AssistantUsageMonth,
  type AssistantUsageQuery,
} from '@inmobiliaria/contracts'
import { and, eq, gte } from 'drizzle-orm'
import { aiUsageMonthly, tenants } from '../../db/schema'
import type { Scope } from '../../lib/scope'
import { safeTimezone } from '../appointments/rules'
import { usagePeriod } from './record'

/*
 * `GET /v1/assistant/usage` (`assistant:configure`): consumo de la IA de la inmobiliaria de
 * la sesión por mes (zona horaria del tenant), con el desglose por origen (WhatsApp, Instagram,
 * Messenger, prueba…) y por modelo. Lee `ai_usage_monthly` con la RLS del admin (solo su tenant).
 */

type MonthlyRow = typeof aiUsageMonthly.$inferSelect

interface Totals {
  turns: number
  tokensIn: number
  tokensOut: number
  tokensThought: number
  tokensCached: number
  toolCalls: number
  fallbacks: number
  timeouts: number
  deadlineHits: number
  avgDurationMs: number
}

function totals(rows: MonthlyRow[]): Totals {
  const sum = (k: keyof MonthlyRow) => rows.reduce((n, r) => n + Number(r[k] ?? 0), 0)
  const turns = sum('turns')
  return {
    turns,
    tokensIn: sum('tokensIn'),
    tokensOut: sum('tokensOut'),
    tokensThought: sum('tokensThought'),
    tokensCached: sum('tokensCached'),
    toolCalls: sum('toolCalls'),
    fallbacks: sum('fallbacks'),
    timeouts: sum('timeouts'),
    deadlineHits: sum('deadlineHits'),
    avgDurationMs: turns ? Math.round(sum('durationMs') / turns) : 0,
  }
}

/** `AAAA-MM-01` de `n` meses antes de `period`. */
function monthsBefore(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number)
  const d = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1 - n, 1))
  return d.toISOString().slice(0, 10)
}

export async function usageByMonth(
  scope: Scope,
  q: AssistantUsageQuery,
  now: Date,
): Promise<AssistantUsage> {
  const tenantId = scope.auth.tenant.id
  return scope.db.read(async (tx) => {
    const [t] = await tx
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
    const timezone = safeTimezone((t?.settings as { timezone?: unknown } | null)?.timezone)
    const current = usagePeriod(now, timezone)
    const first = monthsBefore(current, q.months - 1)
    const rows = await tx
      .select()
      .from(aiUsageMonthly)
      .where(and(eq(aiUsageMonthly.tenantId, tenantId), gte(aiUsageMonthly.period, first)))
    const months: AssistantUsageMonth[] = []
    for (let i = 0; i < q.months; i++) {
      const period = monthsBefore(current, i)
      const inMonth = rows.filter((r) => r.period === period)
      const sources = AI_USAGE_SOURCES.filter((s) => inMonth.some((r) => r.source === s))
      const models = [...new Set(inMonth.map((r) => r.model))].sort()
      months.push({
        period: period.slice(0, 7),
        ...totals(inMonth),
        bySource: sources.map((source: AiUsageSource) => ({
          source,
          ...totals(inMonth.filter((r) => r.source === source)),
        })),
        byModel: models.map((model) => ({
          model,
          ...totals(inMonth.filter((r) => r.model === model)),
        })),
      })
    }
    return { timezone, months }
  })
}
