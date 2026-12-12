import {
  AI_LLM_ERROR_KINDS,
  type AiLlmErrorKind,
  type AiUsageOutcome,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { aiUsageDaily } from '../../db/schema'
import type { AgentUsageAttempt } from '../../integrations/ai/client'

/*
 * suma DIARIA del consumo por proveedor y modelo (`ai_usage_daily`), en la misma
 * transacción que la fila del turno (`record.ts`). Con la cadena de respaldo, cada INTENTO suma
 * sus tokens a SU proveedor/modelo (un intento fallido también pudo gastar); el turno cuenta una
 * vez, en el eslabón que respondió (o en el último que lo intentó si ninguno respondió). La IA
 * llena `usage.provider` y `usage.attempts` siempre (sin cadena, el entorno es un eslabón).
 */

const MAX_ATTEMPTS = 8

const int = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), 2_000_000_000) : 0

/** Intento ya saneado (solo cifras y el tipo de error; nada del proveedor). */
export interface CleanAttempt {
  provider: string
  model: string
  ok: boolean
  error: AiLlmErrorKind | null
  rounds: number
  tokens_in: number
  tokens_out: number
  tokens_thought: number
  tokens_cached: number
}

const ERROR_KINDS: ReadonlySet<string> = new Set(AI_LLM_ERROR_KINDS)

/** `usage.attempts` de la IA → lista acotada y tipada (tolera respuestas viejas sin el campo). */
export function cleanAttempts(raw: unknown): CleanAttempt[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, MAX_ATTEMPTS).flatMap((a: Partial<AgentUsageAttempt> | null) => {
    if (!a || typeof a !== 'object') return []
    const error = typeof a.error === 'string' && ERROR_KINDS.has(a.error) ? a.error : null
    return [
      {
        provider: typeof a.provider === 'string' ? a.provider.slice(0, 40) : '',
        model: typeof a.model === 'string' ? a.model.slice(0, 100) : '',
        ok: a.ok === true,
        error,
        rounds: Math.min(int(a.rounds), 32_000),
        tokens_in: int(a.tokens_in),
        tokens_out: int(a.tokens_out),
        tokens_thought: int(a.tokens_thought),
        tokens_cached: int(a.tokens_cached),
      },
    ]
  })
}

export interface DailyContribution {
  provider: string
  model: string
  turns: number
  backupTurns: number
  failedTurns: number
  tokensIn: number
  tokensOut: number
  tokensThought: number
  tokensCached: number
}

interface TurnTotals {
  provider: string
  model: string
  tokensIn: number
  tokensOut: number
  tokensThought: number
  tokensCached: number
  attempts: CleanAttempt[]
  outcome: AiUsageOutcome
}

/** Reparte el turno en sumas por (proveedor, modelo). */
export function dailyContributions(t: TurnTotals): DailyContribution[] {
  const failed = t.outcome === 'ok' ? 0 : 1
  const byKey = new Map<string, DailyContribution>()
  const slot = (provider: string, model: string) => {
    const key = `${provider}\u0000${model}`
    let c = byKey.get(key)
    if (!c) {
      c = {
        provider,
        model,
        turns: 0,
        backupTurns: 0,
        failedTurns: 0,
        tokensIn: 0,
        tokensOut: 0,
        tokensThought: 0,
        tokensCached: 0,
      }
      byKey.set(key, c)
    }
    return c
  }
  if (t.attempts.length === 0) {
    const c = slot(t.provider, t.model)
    c.turns = 1
    c.failedTurns = failed
    c.tokensIn = t.tokensIn
    c.tokensOut = t.tokensOut
    c.tokensThought = t.tokensThought
    c.tokensCached = t.tokensCached
    return [c]
  }
  const okIndex = t.attempts.findIndex((a) => a.ok)
  const finalIndex = okIndex >= 0 ? okIndex : t.attempts.length - 1
  const final = t.attempts[finalIndex] as CleanAttempt
  for (const a of t.attempts) {
    const c = slot(a.provider, a.model)
    c.tokensIn += a.tokens_in
    c.tokensOut += a.tokens_out
    c.tokensThought += a.tokens_thought
    c.tokensCached += a.tokens_cached
  }
  const f = slot(final.provider, final.model)
  f.turns = 1
  // «Con respaldo»: hubo más de un intento o alguno falló (regla acordada con la IA).
  f.backupTurns = t.attempts.length > 1 || t.attempts.some((a) => !a.ok) ? 1 : 0
  f.failedTurns = failed
  // Una IA que informa intentos sin sus tokens: el total del turno va al eslabón final.
  const attemptTokens = t.attempts.reduce((n, a) => n + a.tokens_in + a.tokens_out, 0)
  if (attemptTokens === 0 && t.tokensIn + t.tokensOut > 0) {
    f.tokensIn = t.tokensIn
    f.tokensOut = t.tokensOut
    f.tokensThought = t.tokensThought
    f.tokensCached = t.tokensCached
  }
  return [...byKey.values()]
}

export async function addDailyUsage(
  tx: Tx,
  e: { tenantId: string; day: string; source: string; contributions: DailyContribution[] },
): Promise<void> {
  for (const c of e.contributions) {
    await tx
      .insert(aiUsageDaily)
      .values({ tenantId: e.tenantId, day: e.day, source: e.source, ...c })
      .onConflictDoUpdate({
        target: [
          aiUsageDaily.tenantId,
          aiUsageDaily.day,
          aiUsageDaily.source,
          aiUsageDaily.provider,
          aiUsageDaily.model,
        ],
        set: {
          turns: sql`${aiUsageDaily.turns} + ${c.turns}`,
          backupTurns: sql`${aiUsageDaily.backupTurns} + ${c.backupTurns}`,
          failedTurns: sql`${aiUsageDaily.failedTurns} + ${c.failedTurns}`,
          tokensIn: sql`${aiUsageDaily.tokensIn} + ${c.tokensIn}`,
          tokensOut: sql`${aiUsageDaily.tokensOut} + ${c.tokensOut}`,
          tokensThought: sql`${aiUsageDaily.tokensThought} + ${c.tokensThought}`,
          tokensCached: sql`${aiUsageDaily.tokensCached} + ${c.tokensCached}`,
          updatedAt: sql`now()`,
        },
      })
  }
}
