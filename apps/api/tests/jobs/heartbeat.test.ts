import { afterEach, describe, expect, it } from 'vitest'
import { type Heartbeat, startHeartbeat } from '../../src/jobs/heartbeat'

const started: Heartbeat[] = []
afterEach(() => {
  for (const h of started.splice(0)) h.stop()
})

function start(probe: () => Promise<void>, now?: () => number) {
  const failures: unknown[] = []
  let recovered = 0
  const h = startHeartbeat(probe, {
    intervalMs: 60_000,
    timeoutMs: 50,
    onFailure: (err) => failures.push(err),
    onRecover: () => recovered++,
    ...(now ? { now } : {}),
  })
  started.push(h)
  return { h, failures, recovered: () => recovered }
}

describe('latido de salud ', () => {
  it('sano tras una comprobación correcta', async () => {
    const { h } = start(async () => {})
    expect(await h.beat()).toBe('ok')
    expect(h.status()).toBe('ok')
    expect(h.lastOkAt()).not.toBeNull()
  })

  it('error antes de la primera comprobación y si la comprobación falla', async () => {
    let fail = true
    const { h, failures, recovered } = start(async () => {
      if (fail) throw new Error('sin base')
    })
    expect(await h.beat()).toBe('error')
    expect(h.status()).toBe('error')
    await h.beat()
    expect(failures).toHaveLength(1) // un aviso por racha, no uno por latido
    fail = false
    expect(await h.beat()).toBe('ok')
    expect(recovered()).toBe(1)
  })

  it('una comprobación colgada cuenta como fallo al vencer el tiempo', async () => {
    const { h, failures } = start(() => new Promise<void>(() => {}))
    expect(await h.beat()).toBe('error')
    expect(String(failures[0])).toContain('no respondió')
  })

  it('un éxito viejo deja de valer (proceso que ya no late)', async () => {
    let t = 1_000_000
    const { h } = start(
      async () => {},
      () => t,
    )
    expect(await h.beat()).toBe('ok')
    t += 3 * 60_000
    expect(h.status()).toBe('ok')
    t += 1
    expect(h.status()).toBe('error')
  })

  it('no lanza comprobaciones encima de otra en curso', async () => {
    let calls = 0
    let release: () => void = () => {}
    const { h } = start(
      () =>
        new Promise<void>((resolve) => {
          calls++
          release = resolve
        }),
    )
    const a = h.beat()
    const b = h.beat()
    release()
    expect(await a).toBe('ok')
    expect(await b).toBe('ok')
    expect(calls).toBe(1)
  })
})
