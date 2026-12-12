import { afterEach, describe, expect, it } from 'vitest'
import { ipKey } from '../../src/auth/login-throttle'
import { ipBucket } from '../../src/lib/ip-bucket'
import { buildUnitApp } from '../support/unit-app'

/*
 * SEC-47: los límites "por IP" agrupan la IPv6 por su /64. Antes, el límite global de la
 * API, el de /auth, el bloqueo de login por IP y "Publica con nosotros" contaban por dirección:
 * rotar dentro del /64 propio daba cupo nuevo en cada petición.
 */

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()))
})

const SAME_64 = ['2001:db8:abcd:12::1', '2001:db8:abcd:12::2', '2001:db8:abcd:12:ffff:1:2:3']

describe('límites por IP con IPv6 (SEC-47)', () => {
  it('el límite global cuenta el /64 completo, no cada dirección', async () => {
    const built = buildUnitApp({ constants: { RATE_LIMIT_MAX: 2 } })
    closers.push(built.close)
    const statuses: number[] = []
    for (const ip of SAME_64) {
      const res = await built.app.request('/nada', { headers: { 'X-Forwarded-For': ip } })
      statuses.push(res.status)
    }
    expect(statuses).toEqual([404, 404, 429])
    // Otro /64 tiene su propia cubeta.
    const other = await built.app.request('/nada', {
      headers: { 'X-Forwarded-For': '2001:db8:abcd:13::1' },
    })
    expect(other.status).toBe(404)
  })

  it('el bloqueo de login por IP usa la misma clave para todo el /64', () => {
    const keys = new Set(SAME_64.map(ipKey))
    expect(keys.size).toBe(1)
    expect(ipKey('203.0.113.7')).toBe('ip:203.0.113.7')
    expect(ipKey('2001:db8:abcd:13::1')).not.toBe(ipKey(SAME_64[0] as string))
  })

  it('ipBucket: IPv4 tal cual, IPv6 por /64 y valores sin IP sin cambios', () => {
    expect(ipBucket('203.0.113.7')).toBe('203.0.113.7')
    expect(ipBucket(SAME_64[0])).toBe('2001:0db8:abcd:0012::/64')
    expect(ipBucket('sin-ip:ana@x.test')).toBe('sin-ip:ana@x.test')
  })
})
