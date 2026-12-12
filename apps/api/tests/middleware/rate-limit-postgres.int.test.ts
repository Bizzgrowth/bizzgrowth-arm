import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, createSqlClient, type DbHandle } from '../../src/db/client'
import { MemoryRateLimitStore } from '../../src/middleware/rate-limit'
import { PostgresRateLimitStore } from '../../src/middleware/rate-limit-postgres'
import { urls as urlsDelTrabajador } from '../support/db/helpers'
import { buildIntApp, Client, type IntApp, ORIGIN } from '../support/int-app'

/*
 * Limitador compartido en PostgreSQL. Dos pools independientes = dos réplicas de la API
 * contra la misma base: el límite debe ser UNO solo.
 */

let a: DbHandle
let b: DbHandle
beforeAll(() => {
  const urls = urlsDelTrabajador()
  a = createDb(urls.admin, { max: 4 })
  b = createDb(urls.admin, { max: 4 })
})
afterAll(async () => {
  await Promise.all([a.close(), b.close()])
})

const key = () => `test:${randomUUID()}`

describe('PostgresRateLimitStore', () => {
  it('consume, bloquea sin consumir y recarga con el tiempo (reloj de PostgreSQL)', async () => {
    const store = new PostgresRateLimitStore(a.db)
    const k = key()
    const r1 = await store.take(k, 3, 3)
    expect(r1).toEqual({ allowed: true, remaining: 2, retryAfter: 0 })
    expect((await store.take(k, 3, 3)).allowed).toBe(true)
    expect((await store.take(k, 3, 3)).allowed).toBe(true)
    const blocked = await store.take(k, 3, 3)
    expect(blocked.allowed).toBe(false)
    expect(blocked.remaining).toBe(0)
    expect(blocked.retryAfter).toBe(1)
    // Los rechazos no consumen: tras ~1 s (1 ficha/s) vuelve a permitir.
    await new Promise((r) => setTimeout(r, 1100))
    expect((await store.take(k, 3, 3)).allowed).toBe(true)
    expect((await store.take(k, 3, 3)).allowed).toBe(false)
  })

  it('dos réplicas comparten el límite, también con peticiones simultáneas', async () => {
    const replicaA = new PostgresRateLimitStore(a.db)
    const replicaB = new PostgresRateLimitStore(b.db)
    const k = key()
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? replicaA : replicaB).take(k, 10, 600)),
    )
    expect(results.filter((r) => r.allowed)).toHaveLength(10)
    // En memoria, cada réplica tendría su propio límite (el problema que resuelve el limitador compartido).
    const memA = new MemoryRateLimitStore()
    const memB = new MemoryRateLimitStore()
    const mem = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? memA : memB).take('k', 10, 600)),
    )
    expect(mem.filter((r) => r.allowed)).toHaveLength(20)
  })

  it('la limpieza borra solo las cubetas que ya estarían llenas', async () => {
    const store = new PostgresRateLimitStore(a.db)
    const full = key()
    const busy = key()
    await store.take(full, 5, 1) // 1 ficha usada; llena de nuevo en 0,2 s
    await store.take(busy, 5, 3600) // llena de nuevo en 12 min
    await new Promise((r) => setTimeout(r, 300))
    await store.sweep()
    const su = createSqlClient(urlsDelTrabajador().admin, { max: 1 })
    try {
      const rows = await su<{ key: string }[]>`
        select key from public.rate_limit_buckets where key in (${full}, ${busy})`
      expect(rows.map((r) => r.key)).toEqual([busy])
    } finally {
      await su.end({ timeout: 5 })
    }
  })

  it('sin base disponible permite la petición (no tumba la API) y registra el error', async () => {
    const broken = createDb('postgres://nadie:x@127.0.0.1:1/nada', { max: 1 })
    const errors: unknown[] = []
    const store = new PostgresRateLimitStore(broken.db, {
      logger: { error: (o: unknown) => errors.push(o), warn: () => {} },
    })
    try {
      expect((await store.take(key(), 2, 60)).allowed).toBe(true)
      expect(errors).toHaveLength(1)
    } finally {
      await broken.close()
    }
  })

  it('la tabla no es accesible para app_user, app_public ni app_report (solo app_admin)', async () => {
    const su = createSqlClient(urlsDelTrabajador().superuser, { max: 1 })
    try {
      const [row] = await su<
        {
          app_user: boolean
          app_public: boolean
          app_report: boolean
          app_admin: boolean
          unlogged: boolean
          rls: boolean
        }[]
      >`
        select has_table_privilege('app_user', 'public.rate_limit_buckets', 'select') as app_user,
               has_table_privilege('app_public', 'public.rate_limit_buckets', 'select') as app_public,
               has_table_privilege('app_report', 'public.rate_limit_buckets', 'select') as app_report,
               has_table_privilege('app_admin', 'public.rate_limit_buckets', 'insert') as app_admin,
               c.relpersistence = 'u' as unlogged,
               c.relforcerowsecurity as rls
          from pg_class c where c.oid = 'public.rate_limit_buckets'::regclass`
      expect(row).toEqual({
        app_user: false,
        app_public: false,
        app_report: false,
        app_admin: true,
        unlogged: true,
        rls: true,
      })
    } finally {
      await su.end({ timeout: 5 })
    }
  })

  it('latencia añadida por petición (mide p50/p95 frente a memoria)', async () => {
    const store = new PostgresRateLimitStore(a.db)
    const mem = new MemoryRateLimitStore()
    const k = key()
    const N = 300
    const measure = async (fn: () => Promise<unknown>) => {
      const times: number[] = []
      for (let i = 0; i < N; i++) {
        const t0 = performance.now()
        await fn()
        times.push(performance.now() - t0)
      }
      times.sort((x, y) => x - y)
      const at = (p: number) => Number((times[Math.floor((N - 1) * p)] ?? 0).toFixed(3))
      return { p50: at(0.5), p95: at(0.95), p99: at(0.99) }
    }
    await store.take(k, 1000, 60) // calienta la conexión
    const pg = await measure(() => store.take(k, 100_000, 60))
    const memory = await measure(() => mem.take(k, 100_000, 60))
    console.info(
      `[limitador] latencia take() ms — postgres ${JSON.stringify(pg)} · memoria ${JSON.stringify(memory)}`,
    )
    // Umbral holgado (máquina compartida con otros agentes): una ida y vuelta local.
    expect(pg.p50).toBeLessThan(20)
  })
})

describe('limitador compartido en la API completa (2 instancias, misma base)', () => {
  let one: IntApp
  let two: IntApp
  beforeAll(async () => {
    const env = { RATE_LIMIT_ENABLED: 'true' }
    const constants = {
      RATE_LIMIT_STORE: 'postgres' as const,
      RATE_LIMIT_AUTH_MAX: 4,
      RATE_LIMIT_MAX: 1000,
    }
    one = await buildIntApp(env, { constants })
    two = await buildIntApp(env, { constants })
  })
  afterAll(async () => {
    await Promise.all([one?.close(), two?.close()])
  })

  it('el límite por IP de /auth se reparte entre las dos instancias', async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 20}`
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) {
      const app = i % 2 ? two.app : one.app
      const res = await new Client(app).call('POST', '/auth/register-tenant', {
        json: {},
        headers: { 'X-Forwarded-For': ip, Origin: ORIGIN },
      })
      statuses.push(res.status)
    }
    // 4 pasan el limitador (400 por cuerpo inválido), el 5.º y 6.º → 429 aunque cambie la instancia.
    expect(statuses).toEqual([400, 400, 400, 400, 429, 429])
  })

  it('login: 429 compartido y el limitador interno de Better Auth usa la misma tabla', async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 20}`
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) {
      const app = i % 2 ? two.app : one.app
      const res = await new Client(app).call('POST', '/auth/sign-in/email', {
        json: { email: `nadie-${randomUUID()}@api-test.test`, password: 'x'.repeat(12) },
        headers: { 'X-Forwarded-For': ip, Origin: ORIGIN },
      })
      statuses.push(res.status)
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429, 429])
    const rows = await one.admin<{ key: string }[]>`
      select key from public.rate_limit_buckets where key like 'ba:%' and key like ${`%${ip}%`}`
    expect(rows.length).toBeGreaterThan(0)
  })
})
