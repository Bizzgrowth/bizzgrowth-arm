import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addMember, type CopilotBench, copilotBench, LAURA, STRANGER } from '../../support/copilot'
import { resetBench } from '../../support/copilot-matrix'
import { copilotReactions, pnJid } from '../../support/copilot-reactions'
import { cleanupTestData } from '../../support/int-app'
import { COPILOT_NUMBER, voiceSetup } from '../../support/voice-call'

/*
 * LLAMADAS A LA LÍNEA POR QR (Evolution, webhook `CALL` real firmado): la línea no puede
 * contestar con audio. A una persona del copiloto se le escribe a dónde llamar (el número del
 * copiloto si las llamadas están listas; si no, que escriba o mande una nota de voz); a un cliente
 * no se le escribe nada. Un aviso por persona cada 2 minutos.
 */

let b: CopilotBench
const SECRET = 'secreto-webhook-qr-0001'
const TOKEN = 'token-instancia-qr-0001'
let seq = 0

async function ring(phone: string, status = 'offer') {
  const res = await b.t.app.request(`/webhooks/whatsapp/evolution/${b.A.channelId}`, {
    method: 'POST',
    body: JSON.stringify({
      event: 'call',
      instance: 'inst',
      data: {
        id: `CALL-${++seq}`,
        from: pnJid(phone),
        chatId: pnJid(phone),
        status,
        isGroup: false,
        isVideo: false,
        date: new Date().toISOString(),
      },
    }),
    headers: { 'x-webhook-secret': SECRET, apikey: TOKEN, 'content-type': 'application/json' },
  })
  expect(res.status).toBe(200)
}

const notices = () =>
  b.provider.sent.filter((s) => s.kind === 'text' && s.text?.includes('No contesto llamadas'))

beforeAll(async () => {
  b = await copilotBench()
  await copilotReactions(b, { secret: SECRET, token: TOKEN }).signWebhook()
  await addMember(b.A.client, {
    name: 'Laura',
    phone: LAURA,
    lid: '201000000000501',
    canEdit: true,
  })
  await b.A.client.put('/v1/tenant/copilot/settings', { enabled: true })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  b.clock.advance(3 * 60_000)
})

describe('llamada a la línea por QR', () => {
  it('persona del equipo (sin llamadas configuradas): que escriba o mande una nota de voz', async () => {
    await ring(LAURA)
    expect(notices()).toHaveLength(1)
    expect(notices()[0]?.text).toContain('Escríbeme o mándame una nota de voz')
    expect(notices()[0]?.text).not.toContain('llama por WhatsApp')
  })

  it('con las llamadas listas: le dice el número del copiloto (te pedirá tu PIN)', async () => {
    await voiceSetup(b, b.A)
    await ring(LAURA)
    expect(notices()[0]?.text).toContain(`llama por WhatsApp al *${COPILOT_NUMBER}*`)
    expect(notices()[0]?.text).toContain('PIN')
  })

  it('un cliente (número desconocido): no se le escribe nada y no se guarda nada', async () => {
    await ring(STRANGER)
    expect(b.provider.sent).toHaveLength(0)
    const [n] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_messages where tenant_id = ${b.A.tenantId}`
    expect(n?.n).toBe(0)
  })

  it('los demás eventos de la misma llamada y otra llamada enseguida: un solo aviso', async () => {
    await ring(LAURA)
    await ring(LAURA, 'ringing')
    await ring(LAURA, 'terminate')
    await ring(LAURA)
    expect(notices()).toHaveLength(1)
  })

  it('copiloto apagado: no se le escribe', async () => {
    await b.A.client.put('/v1/tenant/copilot/settings', { enabled: false })
    await ring(LAURA)
    expect(notices()).toHaveLength(0)
    await b.A.client.put('/v1/tenant/copilot/settings', { enabled: true })
  })
})
