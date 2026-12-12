import { randomUUID } from 'node:crypto'
import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRedis, preferRedis, type RedisHandle } from '../../../src/lib/redis/client'
import {
  createMemoryTtlCounters,
  createRedisTtlCounters,
  createTtlCounters,
  MAX_MEMBERS,
  type TtlCounters,
} from '../../../src/lib/redis/ttl-counters'
import { DOWN_REDIS_URL, REDIS_TEST_URL, testRedis } from '../../support/redis'

/*
 * contadores con TTL (para «personas viendo ahora») y la degradación de Redis.
 * La parte con Redis real corre con `REDIS_TEST_URL` (tests/support/redis.ts).
 */

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Mismas reglas en memoria y en Redis. */
function behaves(name: string, make: () => TtlCounters) {
  it(`${name}: presencia por miembros distintos, renovación, salida y vencimiento`, async () => {
    const c = make()
    const scope = `vistas:${randomUUID()}`
    expect(await c.touch(scope, 'a', 1)).toBe(1)
    expect(await c.touch(scope, 'b', 1)).toBe(2)
    // Renovar al mismo miembro no lo cuenta dos veces.
    expect(await c.touch(scope, 'a', 5)).toBe(2)
    await c.leave(scope, 'b')
    expect(await c.count(scope)).toBe(1)
    await wait(1100)
    expect(await c.touch(scope, 'c', 1)).toBe(2)
    expect(await c.count(`vistas:${randomUUID()}`)).toBe(0)
  })

  it(`${name}: contador simple que caduca tras el primer incremento`, async () => {
    const c = make()
    const key = `visitas:${randomUUID()}`
    expect(await c.increment(key, 1)).toBe(1)
    expect(await c.increment(key, 1, 4)).toBe(5)
    await wait(1100)
    expect(await c.increment(key, 1)).toBe(1)
  })
}

describe('contadores con TTL en memoria (respaldo)', () => {
  behaves('memoria', () => createMemoryTtlCounters())

  it(`tope de ${MAX_MEMBERS} miembros por alcance: sale el que menos renovó`, async () => {
    const c = createMemoryTtlCounters()
    for (let i = 0; i < MAX_MEMBERS + 5; i++) await c.touch('lleno', `m${i}`, 60)
    expect(await c.count('lleno')).toBe(MAX_MEMBERS)
  })
})

describe('Redis caído', () => {
  let down: RedisHandle
  beforeAll(() => {
    down = createRedis(DOWN_REDIS_URL, pino({ level: 'silent' }))
  })
  afterAll(async () => {
    await down.close()
  })

  it('los contadores siguen funcionando con el respaldo en memoria, sin esperar', async () => {
    const c = createTtlCounters(down)
    const started = Date.now()
    expect(await c.touch('s', 'a', 30)).toBe(1)
    expect(await c.touch('s', 'b', 30)).toBe(2)
    expect(Date.now() - started).toBeLessThan(500)
    expect(down.health()).toBe('degradado')
  })

  it('preferRedis: si el comando falla, usa el respaldo y lo registra', async () => {
    const reported: string[] = []
    const fake = {
      ready: () => true,
      reportError: (_: unknown, what: string) => reported.push(what),
    }
    const value = await preferRedis(
      fake,
      () => Promise.reject(new Error('timeout')),
      () => Promise.resolve('respaldo'),
      'prueba',
    )
    expect(value).toBe('respaldo')
    expect(reported).toEqual(['prueba'])
  })
})

describe.skipIf(!REDIS_TEST_URL)('contadores con TTL en Redis real', () => {
  let redis: RedisHandle
  beforeAll(async () => {
    redis = await testRedis()
  })
  afterAll(async () => {
    await redis.close()
  })

  behaves('Redis', () => createRedisTtlCounters(redis))

  it('el alcance caduca solo en Redis (sin purgas) y lo comparten dos conexiones', async () => {
    const other = await testRedis()
    try {
      const scope = `vistas:${randomUUID()}`
      await createTtlCounters(redis).touch(scope, 'a', 2)
      expect(await createTtlCounters(other).touch(scope, 'b', 2)).toBe(2)
      const ttl = await redis.client.pttl(`ttl:${scope}`)
      expect(ttl).toBeGreaterThan(0)
      expect(ttl).toBeLessThanOrEqual(2000)
    } finally {
      await other.close()
    }
  })
})
