import type { RealtimeEvent } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { startAssistantActivity } from '../../../src/modules/messaging/assistant-activity/activity'
import { mintTurnToken, type TurnMode } from '../../../src/modules/messaging/turn-token'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * La pasarela del asistente publica el PASO del Empleado IA en la Bandeja («buscando
 * propiedades…», «revisando la agenda…») solo para el turno REAL en curso de esa conversación:
 * nunca en el chat de prueba, sin turno activo ni para otra inmobiliaria.
 */

const SERVICE_KEY = 's'.repeat(40)
const PHONE = '+573001119146'
let t: TestApp
let A = ''
let B = ''
let conv = ''
let lead = ''

const turnOf = (mode: TurnMode = 'live', tenantId = A) =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId, leadId: lead, conversationId: conv, phone: PHONE, mode, deadline: null },
    new Date(),
  )

async function call(path: string, body: unknown, turn: string, tenantId = A) {
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify(body),
  })
  return res.status
}

async function steps(tenantId: string, fn: () => Promise<void>) {
  const events: RealtimeEvent[] = []
  const off = await t.deps.realtime.subscribe(tenantId, (e) => events.push(e))
  try {
    await fn()
    await new Promise((r) => setTimeout(r, 200))
  } finally {
    await off()
  }
  return events.flatMap((e) =>
    e.type === 'conversation.typing' && e.data.actor === 'assistant' ? [e.data] : [],
  )
}

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  B = (await registerTenant(t.app)).tenantId
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone) values (${A}, ${PHONE}) returning id`
  lead = l?.id ?? ''
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A}, ${lead}) returning id`
  conv = c?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('paso del Empleado IA desde la pasarela', () => {
  it('turno real en curso: buscar propiedades y revisar la agenda se ven en la Bandeja', async () => {
    const activity = startAssistantActivity(t.deps, {
      tenantId: A,
      conversationId: conv,
      customer: null,
    })
    const seen = await steps(A, async () => {
      expect(await call('search-properties', { tenant_id: A }, turnOf())).toBe(200)
      expect(await call('get-free-slots', { tenant_id: A }, turnOf())).not.toBe(401)
    })
    await activity.end()
    expect(seen).toContainEqual(
      expect.objectContaining({
        conversationId: conv,
        state: 'thinking',
        step: 'search_properties',
      }),
    )
    expect(seen).toContainEqual(
      expect.objectContaining({ state: 'thinking', step: 'check_agenda' }),
    )
  })

  it('chat de prueba, sin turno activo u otra inmobiliaria: no se publica ningún paso', async () => {
    const testMode = await steps(A, async () => {
      const activity = startAssistantActivity(t.deps, {
        tenantId: A,
        conversationId: conv,
        customer: null,
      })
      await call('search-properties', { tenant_id: A }, turnOf('test'))
      await activity.end()
    })
    expect(testMode.filter((e) => e.step)).toEqual([])

    const idle = await steps(A, async () => {
      await call('search-properties', { tenant_id: A }, turnOf())
    })
    expect(idle).toEqual([])

    // Turno de B con la conversación de A: la pasarela no lo cruza (cada tenant su canal).
    const activity = startAssistantActivity(t.deps, {
      tenantId: A,
      conversationId: conv,
      customer: null,
    })
    const other = await steps(B, async () => {
      await call('search-properties', { tenant_id: B }, turnOf('live', B), B)
    })
    await activity.end()
    expect(other).toEqual([])
  })
})
