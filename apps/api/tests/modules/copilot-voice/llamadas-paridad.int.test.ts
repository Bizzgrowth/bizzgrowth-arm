import type { CopilotHistoryPage } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { ANA, addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { resetBench } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'
import { setPin, simCall, type VoiceSetup, voiceSetup } from '../../support/voice-call'

/*
 * PARIDAD de la llamada con el copiloto de texto (simulador de ElevenLabs + app completa):
 * consultas al instante, cambios con propuesta leída en voz y el «sí» HABLADO de la misma persona
 * (verificado en la transcripción), «no» cancela, «solo consultar» no cambia nada, al colgar se
 * cancela lo pendiente y llega el resumen por WhatsApp, y todo queda en el hilo de la persona en la
 * Bandeja › Copiloto (pedidos marcados «en llamada», propuesta, traza y la tarjeta de la llamada).
 */

let b: CopilotBench
let v: VoiceSetup
let p406 = ''
const ids: Record<string, string> = {}
const TITLE = 'Apartamento 406 Reserva del Molino'

const pRef = (req: CopilotRunRequest) => String(req.properties.find((p) => p.title === TITLE)?.ref)

async function price() {
  const [r] = await b.t.admin<{ price: string }[]>`
    select price from public.properties where id = ${p406}`
  return Number(r?.price)
}

const priceChange = (to: number) => (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [{ action: 'edit_property', params: { property: pRef(req), changes: { price: to } } }],
})

beforeAll(async () => {
  b = await copilotBench()
  ids.laura = (
    await addMember(b.A.client, {
      name: 'Laura Gómez',
      phone: LAURA,
      lid: '201000000000301',
      canEdit: true,
    })
  ).id
  ids.ana = (await addMember(b.A.client, { name: 'Ana', phone: ANA, lid: '201000000000302' })).id
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city,
      state, bedrooms, status)
    values (${b.A.tenantId}, ${TITLE}, 'apartment', 'sale', 425000000, 'Chía', 'Cundinamarca',
      3, 'active') returning id`
  p406 = p?.id ?? ''
  v = await voiceSetup(b, b.A)
  await setPin(b.A, ids.laura ?? '', '4821')
  await setPin(b.A, ids.ana ?? '', '7305')
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  await b.t.su`delete from public.copilot_voice_calls where tenant_id = ${b.A.tenantId}`
  await b.t.admin`update public.properties set price = 425000000 where id = ${p406}`
  b.clock.advance(2 * 60_000)
})

describe('consultas al instante (mismo servicio del panel)', () => {
  it('«¿cuánto está el 406?»: la respuesta del copiloto, dicha sin símbolos ni enlaces', async () => {
    b.copilot.reply = (req) => ({
      intent: 'query',
      ops: [{ action: 'property_details', params: { property: pRef(req) } }],
    })
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    const r = await call.ask('¿cuánto está el 406?')
    expect(r.body.colgar).toBe(false)
    expect(r.body.respuesta).toContain('Apartamento 406 Reserva del Molino')
    expect(r.body.respuesta).toContain('$425.000.000')
    expect(r.body.respuesta).not.toMatch(/[*•]|https?:\/\//)
    expect(b.copilot.runs).toHaveLength(1)
    expect(b.copilot.runs[0]?.message.text).toBe('¿cuánto está el 406?')
    // Queda en el hilo DIRECTO de la persona, marcado como de la llamada, con su traza.
    const [msg] = await b.t.admin<{ chat: string; provider_message_id: string }[]>`
      select chat, provider_message_id from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'in'`
    expect(msg?.chat).toBe(`directo:${ids.laura}`)
    expect(msg?.provider_message_id).toMatch(/^llamada:[0-9a-f-]{36}:1$/)
    const [trace] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_turn_traces
      where tenant_id = ${b.A.tenantId} and request_id = ${msg?.provider_message_id ?? ''}`
    expect(trace?.n).toBe(1)
  })

  it('«ayuda» por voz: la misma ayuda fija del chat, sin IA', async () => {
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    const r = await call.ask('ayuda')
    expect(r.body.respuesta.length).toBeGreaterThan(40)
    expect(b.copilot.runs).toHaveLength(0)
  })
})

describe('cambios: propuesta leída en voz + «sí» hablado de la misma persona', () => {
  it('«sí» dicho por la persona → se ejecuta con sus permisos y queda auditado', async () => {
    b.copilot.reply = priceChange(400000000)
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    const proposal = await call.ask('cámbiale el precio al 406 a 400 millones')
    expect(proposal.body.respuesta).toContain('$400.000.000')
    expect(await price()).toBe(425000000)
    const yes = await call.ask('sí', 'sí, hazlo')
    expect(yes.body.colgar).toBe(false)
    expect(await price()).toBe(400000000)
    const [log] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log where tenant_id = ${b.A.tenantId}
        and entity = 'property' and entity_id = ${p406} and action like 'property.%'`
    expect(log?.n).toBeGreaterThanOrEqual(1)
  })

  it('el agente manda «sí» pero la persona NO lo dijo → no cambia nada', async () => {
    b.copilot.reply = priceChange(390000000)
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    await call.ask('cámbiale el precio al 406 a 390 millones')
    const fake = await call.ask('sí', 'espera, déjame pensarlo')
    expect(fake.body.respuesta).toContain('necesito oírte decir «sí»')
    expect(await price()).toBe(425000000)
  })

  it('«no» → se cancela y no cambia nada', async () => {
    b.copilot.reply = priceChange(380000000)
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    await call.ask('cámbiale el precio al 406 a 380 millones')
    const no = await call.ask('no', 'no, mejor no')
    expect(no.body.respuesta).toContain('no hice nada')
    expect(await price()).toBe(425000000)
    const [p] = await b.t.admin<{ status: string }[]>`
      select status from public.copilot_actions where tenant_id = ${b.A.tenantId}`
    expect(p?.status).toBe('cancelled')
  })

  it('«Solo consultar»: un cambio pedido por voz no se propone ni se hace', async () => {
    b.copilot.reply = priceChange(300000000)
    const call = simCall(b, v, ANA)
    await call.pin('7305')
    const r = await call.ask('cámbiale el precio al 406 a 300 millones')
    expect(r.body.colgar).toBe(false)
    await call.ask('sí')
    expect(await price()).toBe(425000000)
    const [n] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_actions
      where tenant_id = ${b.A.tenantId} and status = 'applied'`
    expect(n?.n).toBe(0)
  })
})

describe('al colgar', () => {
  it('cierra la llamada (PIN tachado), cancela lo pendiente y manda el resumen UNA vez', async () => {
    b.copilot.reply = priceChange(410000000)
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    await call.ask('cámbiale el precio al 406 a 410 millones')
    await call.ask('sí')
    b.copilot.reply = priceChange(405000000)
    await call.ask('y ahora a 405 millones')
    expect((await call.hangup(200)).status).toBe(200)
    expect((await call.hangup(200)).status).toBe(200)
    const [row] = await b.t.admin<
      {
        status: string
        duration_secs: number
        transcript: { role: string; text: string }[]
        summary_sent_at: Date | null
      }[]
    >`select status, duration_secs, transcript, summary_sent_at from public.copilot_voice_calls
      where tenant_id = ${b.A.tenantId}`
    expect(row?.status).toBe('ended')
    expect(row?.duration_secs).toBe(200)
    expect(row?.summary_sent_at).not.toBeNull()
    const all = JSON.stringify(row?.transcript)
    expect(all).toContain('••••')
    expect(all).not.toContain('4 8 2 1')
    const [pending] = await b.t.admin<{ status: string; result: string }[]>`
      select status, result from public.copilot_actions where tenant_id = ${b.A.tenantId}
      order by created_at desc limit 1`
    expect(pending).toEqual({ status: 'cancelled', result: 'la llamada terminó sin confirmar' })
    expect(await price()).toBe(410000000)
    const summaries = b.provider.sent.filter((s) => s.text?.includes('Resumen de tu llamada'))
    expect(summaries).toHaveLength(1)
    const text = summaries[0]?.text ?? ''
    expect(text).toContain('3 min 20 s')
    expect(text).toContain('cámbiale el precio al 406 a 410 millones')
    expect(text).toContain('Cambios hechos')
    expect(text).toContain('Sin hacer')
    expect(text).toMatch(/Llamadas este mes: \d+ de 300 minutos/)
  })

  it('Bandeja › Copiloto: la llamada y sus pedidos en el hilo de la persona', async () => {
    b.copilot.reply = (req) => ({
      intent: 'query',
      ops: [{ action: 'property_details', params: { property: pRef(req) } }],
    })
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    await call.ask('¿cuánto está el 406?')
    await call.hangup(45)
    const res = await b.A.client.get<CopilotHistoryPage>(
      `/v1/tenant/copilot/history/thread?chat=directo:${ids.laura}`,
    )
    expect(res.status).toBe(200)
    const items = res.body.data.items
    const card = items.find((i) => i.type === 'call')
    expect(card).toMatchObject({
      type: 'call',
      call: {
        status: 'ended',
        durationSecs: 45,
        pinVerified: true,
        requests: 1,
        summarySent: true,
      },
    })
    const asked = items.find((i) => i.type === 'message' && i.direction === 'in' && i.viaCall)
    expect(asked).toMatchObject({ text: '¿cuánto está el 406?' })
    expect(asked && 'trace' in asked ? asked.trace : null).not.toBeNull()
  })
})
