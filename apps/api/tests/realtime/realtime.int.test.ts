import { type RealtimeEvent, realtimeEventSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant } from '../../src/db/tenant'
import { publishEvent } from '../../src/realtime/hub'
import { SSE_MAX_PER_ACTOR } from '../../src/realtime/routes'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
} from '../support/int-app'

let t: IntApp

beforeAll(async () => {
  t = await buildIntApp()
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

/** Abre GET /v1/events y acumula los eventos SSE recibidos. */
async function openStream(cookie: string) {
  const ac = new AbortController()
  const res = await t.app.request('/v1/events', {
    headers: { Cookie: cookie, Origin: ORIGIN },
    signal: ac.signal,
  })
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toContain('text/event-stream')
  const reader = (res.body as ReadableStream<Uint8Array>).getReader()
  const events: { event: string; data: string }[] = []
  let buffer = ''
  const decoder = new TextDecoder()
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let idx = buffer.indexOf('\n\n')
        while (idx >= 0) {
          const block = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          const ev = /^event: (.+)$/m.exec(block)?.[1]
          const data = /^data: (.+)$/m.exec(block)?.[1]
          if (ev && data) events.push({ event: ev, data })
          idx = buffer.indexOf('\n\n')
        }
      }
    } catch {
      // cancelado
    }
  })()
  return {
    events,
    async waitFor(pred: (e: { event: string; data: string }) => boolean, ms = 3000) {
      const start = Date.now()
      while (Date.now() - start < ms) {
        const hit = events.find(pred)
        if (hit) return hit
        await new Promise((r) => setTimeout(r, 25))
      }
      return null
    },
    async close() {
      ac.abort()
      await reader.cancel().catch(() => {})
      await pump
    },
  }
}

describe('SSE /v1/events con LISTEN/NOTIFY', () => {
  it('entrega el evento solo al tenant correcto', async () => {
    const A = await registerTenant(t.app)
    const B = await registerTenant(t.app)
    const sa = await openStream(A.client.cookie)
    const sb = await openStream(B.client.cookie)
    try {
      expect(await sa.waitFor((e) => e.event === 'ready')).not.toBeNull()
      expect(await sb.waitFor((e) => e.event === 'ready')).not.toBeNull()
      expect(t.deps.realtime.listenerCount(A.tenantId)).toBe(1)

      // Mutación real por la API → evento `property.updated` en A.
      const created = await A.client.post<{ id: string }>('/v1/properties', {
        title: 'Casa para evento SSE',
        propertyType: 'house',
        operationType: 'rent',
        price: 2_500_000,
        city: 'Bogotá',
        state: 'Cundinamarca',
      })
      const hit = await sa.waitFor((e) => e.event === 'property.updated')
      expect(hit).not.toBeNull()
      const ev = realtimeEventSchema.parse(JSON.parse(hit?.data ?? '{}')) as RealtimeEvent
      expect(ev).toMatchObject({
        tenantId: A.tenantId,
        data: { id: created.body.data.id, action: 'created' },
      })

      // NOTIFY directo en el canal de A tampoco llega a B.
      await withTenant(
        t.deps.dbs.app,
        { tenantId: A.tenantId, userId: null, role: 'agent' },
        (tx) => publishEvent(tx, A.tenantId, 'lead.updated', { id: A.userId, status: 'won' }),
      )
      expect(await sa.waitFor((e) => e.event === 'lead.updated')).not.toBeNull()
      expect(await sb.waitFor((e) => e.event !== 'ready', 400)).toBeNull()

      // Un evento en una transacción revertida NO se entrega.
      await withTenant(
        t.deps.dbs.app,
        { tenantId: A.tenantId, userId: null, role: 'agent' },
        async (tx) => {
          await publishEvent(tx, A.tenantId, 'document.updated', { id: A.userId, status: 'ready' })
          throw new Error('rollback')
        },
      ).catch(() => {})
      expect(await sa.waitFor((e) => e.event === 'document.updated', 400)).toBeNull()
    } finally {
      await sa.close()
      await sb.close()
    }
    // Al cerrar, se libera el LISTEN.
    const start = Date.now()
    while (t.deps.realtime.listenerCount() > 0 && Date.now() - start < 2000) {
      await new Promise((r) => setTimeout(r, 25))
    }
    expect(t.deps.realtime.listenerCount()).toBe(0)
  })

  it('tope de conexiones abiertas por usuario: la siguiente es 429 y al cerrar una se libera ', async () => {
    const A = await registerTenant(t.app)
    const B = await registerTenant(t.app)
    const open = []
    for (let i = 0; i < SSE_MAX_PER_ACTOR; i++) open.push(await openStream(A.client.cookie))
    try {
      const extra = await t.app.request('/v1/events', {
        headers: { Cookie: A.client.cookie, Origin: ORIGIN },
      })
      expect(extra.status).toBe(429)
      expect(extra.headers.get('retry-after')).toBe('30')
      expect(((await extra.json()) as { error: { code: string } }).error.code).toBe('RATE_LIMITED')
      // El tope es por usuario: otra inmobiliaria no se ve afectada.
      const other = await openStream(B.client.cookie)
      await other.close()
      // Al cerrar una conexión vuelve a haber cupo.
      await open.pop()?.close()
      const start = Date.now()
      let again: Awaited<ReturnType<typeof openStream>> | null = null
      while (!again && Date.now() - start < 3000) {
        const res = await t.app.request('/v1/events', {
          headers: { Cookie: A.client.cookie, Origin: ORIGIN },
        })
        if (res.status === 200) {
          await res.body?.cancel()
          again = await openStream(A.client.cookie).catch(() => null)
        } else await new Promise((r) => setTimeout(r, 50))
      }
      expect(again).not.toBeNull()
      await again?.close()
    } finally {
      await Promise.all(open.map((s) => s.close()))
    }
  })

  it('sin sesión → 401', async () => {
    expect((await t.app.request('/v1/events')).status).toBe(401)
  })
})
