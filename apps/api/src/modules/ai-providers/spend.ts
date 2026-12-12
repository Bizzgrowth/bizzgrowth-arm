import type { AiSpend, AiSpendBucket, AiSpendQuery, AiSpendTotals } from '@inmobiliaria/contracts'
import { type SQL, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'

/*
 * GASTO Y CONSUMO DE LA IA de toda la plataforma. Lee
 * `ai_usage_daily` (día en la zona de cada inmobiliaria; sobrevive a la purga de los turnos)
 * como sistema y calcula el costo AL LEER con `ai_model_prices`:
 *
 *   costo = (entrada − caché) × precio de entrada + caché × precio en caché (o el de entrada)
 *           + salida × precio de salida        (USD por millón de tokens)
 *
 * Convención de la IA (`apps/ai`, UsageOut): `tokens_in` INCLUYE los servidos desde la caché y
 * `tokens_out` INCLUYE el razonamiento (`tokens_thought` es solo el desglose). Un modelo sin
 * precio cuenta 0 USD y sus tokens van a `unpricedTokens` (la consola avisa que falta el precio).
 */

type Deps = Pick<AppDeps, 'data'>

interface Row extends Record<string, unknown> {
  start: string
  provider: string
  model: string
  tenant_id: string
  tenant_name: string
  turns: number
  backup_turns: number
  failed_turns: number
  tokens_in: number
  tokens_out: number
  tokens_thought: number
  tokens_cached: number
  input_price: string | null
  cached_price: string | null
  output_price: string | null
}

const BUCKET_SQL: Record<AiSpendBucket, SQL> = {
  day: sql`d.day`,
  week: sql`date_trunc('week', d.day)::date`,
  month: sql`date_trunc('month', d.day)::date`,
  year: sql`date_trunc('year', d.day)::date`,
}

const zero = (): AiSpendTotals => ({
  turns: 0,
  backupTurns: 0,
  failedTurns: 0,
  tokensIn: 0,
  tokensOut: 0,
  tokensThought: 0,
  tokensCached: 0,
  costUsd: 0,
  unpricedTokens: 0,
})

const price = (v: string | null) => (v === null ? null : Number(v))

/** Costo en USD de una fila (null si el modelo no tiene precio de entrada y salida). */
export function rowCost(r: {
  tokensIn: number
  tokensOut: number
  tokensCached: number
  input: number | null
  cached: number | null
  output: number | null
}): number | null {
  if (r.input === null || r.output === null) return null
  const cached = Math.min(r.tokensCached, r.tokensIn)
  const fresh = r.tokensIn - cached
  return (fresh * r.input + cached * (r.cached ?? r.input) + r.tokensOut * r.output) / 1_000_000
}

function add(t: AiSpendTotals, r: Row): void {
  const tokensIn = Number(r.tokens_in)
  const tokensOut = Number(r.tokens_out)
  const tokensCached = Number(r.tokens_cached)
  t.turns += Number(r.turns)
  t.backupTurns += Number(r.backup_turns)
  t.failedTurns += Number(r.failed_turns)
  t.tokensIn += tokensIn
  t.tokensOut += tokensOut
  t.tokensThought += Number(r.tokens_thought)
  t.tokensCached += tokensCached
  const cost = rowCost({
    tokensIn,
    tokensOut,
    tokensCached,
    input: price(r.input_price),
    cached: price(r.cached_price),
    output: price(r.output_price),
  })
  if (cost === null) t.unpricedTokens += tokensIn + tokensOut
  else t.costUsd += cost
}

/** Redondeo final a 6 decimales (el costo de un turno ronda milésimas de dólar). */
const settle = <T extends AiSpendTotals>(t: T): T => ({
  ...t,
  costUsd: Math.round(t.costUsd * 1_000_000) / 1_000_000,
})

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const utc = (s: string) => new Date(`${s}T00:00:00Z`)

/** Inicio del período que contiene `day` (semana ISO desde el lunes, como `date_trunc`). */
export function bucketStart(day: string, bucket: AiSpendBucket): string {
  const d = utc(day)
  if (bucket === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  if (bucket === 'month') d.setUTCDate(1)
  if (bucket === 'year') d.setUTCMonth(0, 1)
  return ymd(d)
}

/** Todos los inicios de período del rango (los vacíos se muestran en cero). */
export function bucketStarts(from: string, to: string, bucket: AiSpendBucket): string[] {
  const out: string[] = []
  const d = utc(bucketStart(from, bucket))
  const end = utc(to).getTime()
  while (d.getTime() <= end && out.length < 2000) {
    out.push(ymd(d))
    if (bucket === 'day') d.setUTCDate(d.getUTCDate() + 1)
    else if (bucket === 'week') d.setUTCDate(d.getUTCDate() + 7)
    else if (bucket === 'month') d.setUTCMonth(d.getUTCMonth() + 1)
    else d.setUTCFullYear(d.getUTCFullYear() + 1)
  }
  return out
}

export async function spend(deps: Deps, q: AiSpendQuery): Promise<AiSpend> {
  const filters: SQL[] = [sql`d.day BETWEEN ${q.from}::date AND ${q.to}::date`]
  if (q.provider) filters.push(sql`d.provider = ${q.provider}`)
  if (q.model) filters.push(sql`d.model = ${q.model}`)
  if (q.tenantId) filters.push(sql`d.tenant_id = ${q.tenantId}::uuid`)
  const start = BUCKET_SQL[q.bucket]
  const rows = await deps.data.withSystem(
    (tx) =>
      tx.execute<Row>(sql`
        SELECT ${start}::text AS start, d.provider, d.model, d.tenant_id::text AS tenant_id,
               t.name AS tenant_name,
               sum(d.turns)::int AS turns, sum(d.backup_turns)::int AS backup_turns,
               sum(d.failed_turns)::int AS failed_turns,
               sum(d.tokens_in)::float8 AS tokens_in, sum(d.tokens_out)::float8 AS tokens_out,
               sum(d.tokens_thought)::float8 AS tokens_thought,
               sum(d.tokens_cached)::float8 AS tokens_cached,
               max(p.input_per_mtok)::text AS input_price,
               max(p.cached_input_per_mtok)::text AS cached_price,
               max(p.output_per_mtok)::text AS output_price
          FROM public.ai_usage_daily d
          JOIN public.tenants t ON t.id = d.tenant_id
          LEFT JOIN public.ai_model_prices p ON p.provider = d.provider AND p.model = d.model
         WHERE ${sql.join(filters, sql` AND `)}
         GROUP BY 1, d.provider, d.model, d.tenant_id, t.name`),
    { readOnly: true },
  )

  const totals = zero()
  const series = new Map(bucketStarts(q.from, q.to, q.bucket).map((s) => [s, zero()]))
  const byProvider = new Map<string, AiSpendTotals>()
  const byModel = new Map<
    string,
    AiSpendTotals & { provider: string; model: string; priced: boolean }
  >()
  const byTenant = new Map<string, AiSpendTotals & { tenantId: string; tenantName: string }>()
  for (const r of rows) {
    add(totals, r)
    let point = series.get(r.start)
    if (!point) {
      point = zero()
      series.set(r.start, point)
    }
    add(point, r)
    let p = byProvider.get(r.provider)
    if (!p) {
      p = zero()
      byProvider.set(r.provider, p)
    }
    add(p, r)
    const mk = `${r.provider}\u0000${r.model}`
    let m = byModel.get(mk)
    if (!m) {
      m = {
        ...zero(),
        provider: r.provider,
        model: r.model,
        priced: r.input_price !== null && r.output_price !== null,
      }
      byModel.set(mk, m)
    }
    add(m, r)
    let t = byTenant.get(r.tenant_id)
    if (!t) {
      t = { ...zero(), tenantId: r.tenant_id, tenantName: r.tenant_name }
      byTenant.set(r.tenant_id, t)
    }
    add(t, r)
  }
  const byCost = (a: AiSpendTotals, b: AiSpendTotals) =>
    b.costUsd - a.costUsd || b.tokensIn + b.tokensOut - (a.tokensIn + a.tokensOut)
  return {
    from: q.from,
    to: q.to,
    bucket: q.bucket,
    totals: settle(totals),
    series: [...series.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([s, t]) => ({ start: s, ...settle(t) })),
    byProvider: [...byProvider.entries()]
      .map(([provider, t]) => ({ provider, ...settle(t) }))
      .sort(byCost),
    byModel: [...byModel.values()].map(settle).sort(byCost),
    byTenant: [...byTenant.values()].map(settle).sort(byCost),
  }
}
