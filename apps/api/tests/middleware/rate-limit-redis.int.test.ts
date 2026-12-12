import { randomInt, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type DbHandle } from '../../src/db/client'
import { createRedis, type RedisHandle } from '../../src/lib/redis/client'
import { PostgresRateLimitStore } from '../../src/middleware/rate-limit-postgres'
import {
  FailoverRateLimitStore,
  RATE_LIMIT_PREFIX,
  RedisRateLimitStore,
} from '../../src/middleware/rate-limit-redis'
import { urls } from '../support/db/helpers'
import {
  buildIntApp,
  Client,
  type IntApp,
  ORIGIN,
  registerTenant,
  TEST_DOMAIN,
  uniq,
} from '../support/int-app'
import { DOWN_REDIS_URL, REDIS_TEST_URL, testRedis } from '../support/redis'

/*
 * limitador en Redis (token bucket en Lua) y degradación a PostgreSQL con Redis caído.
 * Las pruebas con Redis real necesitan `REDIS_TEST_URL` (tests/support/redis.ts); las de Redis
 * caído corren siempre.
 */

const key = () => `test:${randomUUID()}`
const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`

let pg: DbHandle
beforeAll(() => {
  pg = createDb(urls().admin, { max: 4 })
})
afterAll(async () => {
  await pg.close()
})

describe.skipIf(!REDIS_TEST_URL)('RedisRateLimitStore (Redis real)', () => {
  let a: RedisHandle
  let b: RedisHandle
  beforeAll(async () => {
    a = await testRedis()
    b = await testRedis()
  })
  afterAll(async () => {
    await Promise.all([a.close(), b.close()])
  })

  it('consume, bloquea sin consumir, recarga con el tiempo y la cubeta caduca al llenarse', async () => {
    const store = new RedisRateLimitStore(a)
    const k = key()
    expect(await store.take(k, 3, 3)).toEqual({ allowed: true, remaining: 2, retryAfter: 0 })
    expect((await store.take(k, 3, 3)).allowed).toBe(true)
    expect((await store.take(k, 3, 3)).allowed).toBe(true)
    const blocked = await store.take(k, 3, 3)
    expect(blocked).toMatchObject({ allowed: false, remaining: 0, retryAfter: 1 })
    const ttl = await a.client.pttl(`${RATE_LIMIT_PREFIX}${k}`)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(3000)
    await new Promise((r) => setTimeout(r, 1100))
    expect((await store.take(k, 3, 3)).allowed).toBe(true)
    expect((await store.take(k, 3, 3)).allowed).toBe(false)
  })

  it('dos réplicas (dos conexiones) comparten el límite, también con 40 peticiones simultáneas', async () => {
    const k = key()
    const ra = new RedisRateLimitStore(a)
    const rb = new RedisRateLimitStore(b)
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? ra : rb).take(k, 10, 600)),
    )
    expect(results.filter((r) => r.allowed)).toHaveLength(10)
  })

  it('latencia de take(): Redis frente a PostgreSQL (p50/p95/p99, se imprime)', async () => {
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
    const redis = new RedisRateLimitStore(a)
    const postgres = new PostgresRateLimitStore(pg.db)
    const k = key()
    await redis.take(k, 1000, 60)
    await postgres.take(k, 1000, 60)
    const r = await measure(() => redis.take(k, 100_000, 60))
    const p = await measure(() => postgres.take(k, 100_000, 60))
    console.info(
      `[redis] latencia take() ms — redis ${JSON.stringify(r)} · postgres ${JSON.stringify(p)}`,
    )
    expect(r.p50).toBeLessThan(20)
  })
})

describe('Redis caído: el limitador degrada a PostgreSQL y sigue limitando', () => {
  let down: RedisHandle
  beforeAll(() => {
    down = createRedis(DOWN_REDIS_URL, pino({ level: 'silent' }))
  })
  afterAll(async () => {
    await down.close()
  })

  it('cada petición va a PostgreSQL sin esperar a Redis', async () => {
    expect(down.health()).toBe('degradado')
    const store = new FailoverRateLimitStore(down, new PostgresRateLimitStore(pg.db))
    const k = key()
    const started = Date.now()
    expect((await store.take(k, 2, 600)).allowed).toBe(true)
    expect((await store.take(k, 2, 600)).allowed).toBe(true)
    expect((await store.take(k, 2, 600)).allowed).toBe(false)
    expect(Date.now() - started).toBeLessThan(2000)
    const rows = await pg.db.execute(sql`select 1 from public.rate_limit_buckets where key = ${k}`)
    expect(rows).toHaveLength(1)
  })
})

const MODES = [
  { name: 'Redis caído', url: DOWN_REDIS_URL, health: 'degradado', skip: false },
  { name: 'Redis', url: REDIS_TEST_URL, health: 'ok', skip: !REDIS_TEST_URL },
] as const

for (const mode of MODES) {
  describe.skipIf(mode.skip)(`límites de la API — ${mode.name}`, () => {
    let t: IntApp
    beforeAll(async () => {
      t = await buildIntApp(
        { REDIS_URL: mode.url ?? '', RATE_LIMIT_ENABLED: 'true' },
        {
          constants: {
            // Como producción: PostgreSQL es el respaldo de Redis.
            RATE_LIMIT_STORE: 'postgres',
            RATE_LIMIT_MAX: 6,
            RATE_LIMIT_TENANT_MAX: 4,
            RATE_LIMIT_AUTH_MAX: 2,
          },
        },
      )
      if (mode.health === 'ok') expect(await t.deps.redis?.whenReady(5000)).toBe(true)
    })
    afterAll(async () => {
      await t.su`delete from public.partner_requests where email like ${`%@${TEST_DOMAIN}`}`
      await t.su`delete from public.tenants where id in (
        select tenant_id from public.users where email like ${`%@${TEST_DOMAIN}`})`
      await t.su`delete from auth."user" where email like ${`%@${TEST_DOMAIN}`}`
      await t.close()
    })

    const get = (path: string, ip: string) =>
      t.app.request(path, { headers: { 'x-forwarded-for': ip } })

    async function bucketRows(like: string) {
      const rows = await t.admin`select 1 from public.rate_limit_buckets where key like ${like}`
      return rows.length
    }

    it(`/health: 200 con "redis": "${mode.health}"`, async () => {
      const res = await t.app.request('/health')
      expect(res.status).toBe(200)
      const body = (await res.json()) as { data: { checks: Record<string, string> } }
      expect(body.data.checks).toMatchObject({ db: 'ok', redis: mode.health })
    })

    it('límite global por IP (IPv6 por /64, SEC-47)', async () => {
      const ip = randomIp()
      for (let i = 0; i < 6; i++) expect((await get('/auth/config', ip)).status).toBe(200)
      const over = await get('/auth/config', ip)
      expect(over.status).toBe(429)
      expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
      expect((await get('/auth/config', randomIp())).status).toBe(200)

      const v6 = `2001:db8:${randomInt(65_536).toString(16)}:${randomInt(65_536).toString(16)}`
      for (let i = 0; i < 6; i++)
        expect((await get('/auth/config', `${v6}::${i + 1}`)).status).toBe(200)
      // Otra dirección del MISMO /64: comparte la cubeta.
      expect((await get('/auth/config', `${v6}:ffff::99`)).status).toBe(429)

      const stored = await bucketRows(`ip:${ip}`)
      expect(stored).toBe(mode.health === 'ok' ? 0 : 1)
      if (mode.health === 'ok') {
        expect(await t.deps.redis?.client.exists(`${RATE_LIMIT_PREFIX}ip:${ip}`)).toBe(1)
      }
    })

    it('límite por inmobiliaria en /v1 (cualquier IP)', async () => {
      const { client } = await registerTenant(t.app)
      const call = () =>
        client.call('GET', '/v1/properties', { headers: { 'X-Forwarded-For': randomIp() } })
      for (let i = 0; i < 4; i++) expect((await call()).status).toBe(200)
      const over = await call()
      expect(over.status).toBe(429)
      expect(over.body.error.code).toBe('RATE_LIMITED')
    })

    it('límite de /auth/* por IP (inicio de sesión)', async () => {
      const ip = randomIp()
      const c = new Client(t.app)
      const signIn = () =>
        c.call('POST', '/auth/sign-in/email', {
          json: { email: `nadie-${uniq()}@${TEST_DOMAIN}`, password: 'Clave-Equivocada-2026' },
          headers: { 'X-Forwarded-For': ip },
        })
      expect((await signIn()).status).toBe(401)
      expect((await signIn()).status).toBe(401)
      expect((await signIn()).status).toBe(429)
    })

    it('formulario público («Publica con nosotros»): 3 por hora por IP', async () => {
      const ip = randomIp()
      const post = () =>
        t.app.request('/public/portal/partner-requests', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, origin: ORIGIN },
          body: JSON.stringify({
            companyName: `Inmobiliaria Redis ${uniq()}`,
            nit: '900.123.456-7',
            contactName: 'Laura Gómez',
            contactRole: 'Gerente comercial',
            email: `solicitud-${uniq()}@${TEST_DOMAIN}`,
            phone: '+57 300 555 0199',
            cities: 'Medellín',
            propertyRange: '21-100',
            siteOrSocial: 'instagram.com/inmo',
            message: 'Queremos publicar nuestros apartamentos.',
            consent: true,
          }),
        })
      for (let i = 0; i < 3; i++) expect((await post()).status).toBe(202)
      expect((await post()).status).toBe(429)
    })
  })
}
