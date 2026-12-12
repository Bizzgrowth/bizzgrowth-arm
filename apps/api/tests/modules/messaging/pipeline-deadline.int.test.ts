import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentRunRequest, AgentRunResult } from '../../../src/integrations/ai/client'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * plazos coherentes de punta a punta: la API corta la llamada a la IA al vencer
 * `AI_AGENT_TIMEOUT_MS` (aquí 150 ms), no le responde nada al cliente y escala; lo que la
 * IA intente escribir DESPUÉS (con el `turn_token` de ese turno) la pasarela lo rechaza con 409
 * `TURN_EXPIRED` y no deja efectos. El consumo queda con `outcome = timeout`.
 */

const SERVICE_KEY = 's'.repeat(40)
const CLIENT = '+573001117777'
const provider = fakeProvider('evolution')
const clock = testClock()
const base = fakeAi()
let late: Promise<number> | null = null
let t: TestApp
let A: { tenantId: string; channelId: string }

const ai = {
  ...base,
  ai: {
    ...base.ai,
    runAgent(req: AgentRunRequest): Promise<AgentRunResult> {
      base.runs.push(req)
      // La IA "piensa" más que el plazo y luego intenta crear una escalación.
      late = (async () => {
        await new Promise((r) => setTimeout(r, 400))
        clock.advance(5_000)
        const res = await t.app.request('/internal/bot/create-escalation', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${SERVICE_KEY}`,
            'X-Tenant-Id': req.tenant.id,
            'X-Bot-Turn': req.turn_token ?? '',
          },
          body: JSON.stringify({
            tenant_id: req.tenant.id,
            lead_id: req.lead?.id,
            reason: 'Escritura tardía de la IA',
          }),
        })
        return res.status
      })()
      return late.then(() => ({
        reply_text: 'Respuesta que ya nadie espera',
        media: [],
        actions_performed: [],
        escalated: false,
        context_update: null,
        usage: null,
        skipped_reason: null,
        fallback: false,
      }))
    },
  },
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock, constants: { AI_AGENT_TIMEOUT_MS: 150 } })
  const a = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('plazo del turno', () => {
  it('corta a tiempo: nada al cliente + escalación; la escritura tardía → 409 sin efectos', async () => {
    await t.deps.integrations.queue.send(JOB_NAMES.inbound, {
      ...serializeInbound({
        tenantId: A.tenantId,
        channelId: A.channelId,
        provider: 'evolution',
        from: CLIENT,
        replyTo: CLIENT.slice(1),
        messageId: `DL-${Date.now()}`,
        type: 'text',
        text: 'Hola, ¿tienen apartamentos?',
        mediaRef: null,
        fromMe: false,
        isGroup: false,
        buttonPayload: null,
        senderName: 'Cliente Plazo',
        timestamp: clock.now(),
      }),
    })
    await t.queue.runAll((n) => n === JOB_NAMES.inbound)
    clock.advance(60_000)
    const started = Date.now()
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    // La API no se quedó colgada esperando a la IA (el corte real lo prueban: nada al cliente, la
    // escalación y el 409 de abajo). Tope amplio: con la máquina cargada (, cinco suites a
    // la vez) el turno tardó 3 s sin que nada fallara.
    expect(Date.now() - started).toBeLessThan(10_000)
    // al cliente no le llega nada (ni contingencia ni aviso de privacidad).
    expect(provider.texts()).toEqual([])
    const escalations = await t.admin<{ reason_detail: string }[]>`
      select reason_detail from public.escalations where tenant_id = ${A.tenantId}`
    expect(escalations).toHaveLength(1)
    expect(escalations[0]?.reason_detail).toMatch(/no pudo responder/)

    // La IA siguió y quiso escribir después del plazo: la pasarela lo rechazó.
    expect(await late).toBe(409)
    const [after] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.escalations where tenant_id = ${A.tenantId}`
    expect(after?.n).toBe(1)

    const [usage] = await t.admin<{ outcome: string; source: string }[]>`
      select outcome, source from public.ai_usage_turns where tenant_id = ${A.tenantId}`
    expect(usage).toEqual({ outcome: 'timeout', source: 'whatsapp' })
  })
})
