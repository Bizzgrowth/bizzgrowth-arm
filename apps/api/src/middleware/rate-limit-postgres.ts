import { sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import type { Logger } from '../lib/logger'
import type { RateLimitResult, RateLimitStore } from './rate-limit'

/**
 * Almacén del limitador compartido entre réplicas (`RATE_LIMIT_STORE=postgres`).
 *
 * Mismo token bucket que `MemoryRateLimitStore`, con el estado en `public.rate_limit_buckets`
 * (UNLOGGED, solo `app_admin`). Cada `take` es UNA sentencia atómica:
 *
 *   INSERT … VALUES (clave, cap − 1, permitido) ON CONFLICT (key) DO UPDATE
 *     SET tokens = recarga − (recarga ≥ 1 ? 1 : 0), allowed = recarga ≥ 1, …
 *   RETURNING tokens, allowed
 *
 * con `recarga = least(cap, tokens + segundos_transcurridos × cap / ventana)`. El bloqueo de
 * fila de `ON CONFLICT` serializa las peticiones simultáneas de la misma clave (no hay carrera
 * entre réplicas) y el reloj es el de PostgreSQL (`clock_timestamp()`, evaluado tras obtener
 * el bloqueo), así que no importa el desfase entre servidores. Las peticiones rechazadas no
 * consumen ficha.
 *
 * Limpieza: `full_at` = cuándo la cubeta estaría llena; una fila llena equivale a no tenerla.
 * Cada réplica borra las vencidas como mucho cada `sweepEveryMs` (en segundo plano) y el job
 * diario de mantenimiento también (`auth/maintenance.ts`).
 *
 * Si la base no responde se PERMITE la petición (se registra el error, como mucho uno por
 * minuto): sin base la API tampoco puede atender, y un limitador caído no debe tumbarla.
 */
export class PostgresRateLimitStore implements RateLimitStore {
  readonly kind = 'postgres' as const
  private lastSweep = 0
  private lastErrorLog = 0

  constructor(
    private readonly db: Db,
    private readonly options: {
      logger?: Pick<Logger, 'warn' | 'error'>
      sweepEveryMs?: number
      now?: () => number
    } = {},
  ) {}

  async take(key: string, capacity: number, windowSeconds: number): Promise<RateLimitResult> {
    const cap = Math.max(1, capacity)
    const rate = cap / windowSeconds
    this.maybeSweep()
    try {
      const refill = sql`least(${cap}::float8, b.tokens + greatest(0, extract(epoch from (clock_timestamp() - b.updated_at))) * ${rate}::float8)`
      const rows = await this.db.execute<{ tokens: number; allowed: boolean }>(sql`
        insert into public.rate_limit_buckets as b (key, tokens, allowed, updated_at, full_at)
        values (
          ${key}, ${cap - 1}::float8, true, clock_timestamp(),
          clock_timestamp() + make_interval(secs => ${1 / rate}::float8)
        )
        on conflict (key) do update set
          tokens = ${refill} - case when ${refill} >= 1 then 1 else 0 end,
          allowed = ${refill} >= 1,
          updated_at = clock_timestamp(),
          full_at = clock_timestamp() + make_interval(
            secs => (${cap}::float8 - (${refill} - case when ${refill} >= 1 then 1 else 0 end)) / ${rate}::float8
          )
        returning tokens, allowed`)
      const row = rows[0]
      if (!row) return this.failOpen(cap, new Error('sin fila'))
      const tokens = Number(row.tokens)
      return {
        allowed: row.allowed,
        remaining: Math.max(0, Math.floor(tokens)),
        retryAfter: row.allowed ? 0 : Math.max(1, Math.ceil((1 - tokens) / rate)),
      }
    } catch (err) {
      return this.failOpen(cap, err)
    }
  }

  /** Borra las cubetas que ya estarían llenas. Devuelve cuántas. */
  async sweep(): Promise<number> {
    const res = await this.db.execute(
      sql`delete from public.rate_limit_buckets where full_at < clock_timestamp()`,
    )
    return res.count ?? 0
  }

  private maybeSweep() {
    const now = (this.options.now ?? Date.now)()
    if (now - this.lastSweep < (this.options.sweepEveryMs ?? 300_000)) return
    this.lastSweep = now
    this.sweep().catch((err: unknown) => this.logError(err, 'limpieza del limitador'))
  }

  private failOpen(capacity: number, err: unknown): RateLimitResult {
    this.logError(err, 'limitador en PostgreSQL no disponible: se permite la petición')
    return { allowed: true, remaining: capacity - 1, retryAfter: 0 }
  }

  private logError(err: unknown, msg: string) {
    const now = (this.options.now ?? Date.now)()
    if (now - this.lastErrorLog < 60_000) return
    this.lastErrorLog = now
    this.options.logger?.error({ err }, msg)
  }
}
