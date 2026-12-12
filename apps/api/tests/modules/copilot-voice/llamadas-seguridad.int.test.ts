import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ANA,
  addMember,
  type CopilotBench,
  copilotBench,
  LAURA,
  STRANGER,
} from '../../support/copilot'
import { resetBench } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'
import { setPin, simCall, type VoiceSetup, voiceSetup } from '../../support/voice-call'

/*
 * LLAMADAS DE WHATSAPP AL COPILOTO: seguridad, con el simulador de ElevenLabs contra la app
 * completa. Solo personas del copiloto encendidas y conectadas, con su número de WhatsApp y su PIN
 * (3 intentos y bloqueo de 15 min); un número desconocido (un cliente) oye una frase fija y se
 * cuelga SIN IA; webhooks sin secreto o sin firma → 401; tope de minutos del mes y por llamada;
 * aislamiento entre inmobiliarias.
 */

let b: CopilotBench
let v: VoiceSetup
let vB: VoiceSetup
const NOT_CONNECTED = '+573001110077'
const READER_LID = '201000000000203'
const ids: Record<string, string> = {}

const calls = () =>
  b.t.admin<{ status: string; reason: string | null; member_id: string | null }[]>`
    select status, reason, member_id from public.copilot_voice_calls
    where tenant_id = ${b.A.tenantId} order by created_at`

beforeAll(async () => {
  b = await copilotBench()
  ids.laura = (
    await addMember(b.A.client, {
      name: 'Laura Gómez',
      phone: LAURA,
      lid: '201000000000201',
      canEdit: true,
    })
  ).id
  ids.ana = (await addMember(b.A.client, { name: 'Ana', phone: ANA, lid: '201000000000202' })).id
  ids.new = (await addMember(b.A.client, { name: 'Sin conectar', phone: NOT_CONNECTED })).id
  v = await voiceSetup(b, b.A)
  vB = await voiceSetup(b, b.B)
  await setPin(b.A, ids.laura ?? '', '4821')
  await setPin(b.A, ids.ana ?? '', '7305')
  await setPin(b.A, ids.new ?? '', '9152')
  void READER_LID
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  await b.t
    .su`delete from public.copilot_voice_calls where tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
  await b.t.su`update public.copilot_voice_pins set failed_attempts = 0, locked_until = null`
  await b.t.su`update public.copilot_voice_settings set enabled = true, monthly_minutes = 300`
  await b.t.su`update public.tenants set copilot_enabled = true where id = ${b.A.tenantId}`
})

describe('número desconocido (un cliente): frase fija, colgar y sin IA', () => {
  it('inicio: no autorizado y el saludo de «solo el equipo»; herramientas: colgar', async () => {
    const call = simCall(b, v, STRANGER)
    const init = await call.init()
    expect(init.status).toBe(200)
    expect(init.body.dynamic_variables).toMatchObject({ autorizado: 'no', nombre: '' })
    expect(init.body.dynamic_variables.saludo).toContain('solo para el equipo')
    const pin = await call.pin('4821')
    expect(pin.body).toEqual({
      respuesta: expect.stringContaining('solo para el equipo'),
      colgar: true,
    })
    const ask = await call.ask('¿cuánto está el 406?')
    expect(ask.body.colgar).toBe(true)
    expect(b.copilot.runs).toHaveLength(0)
    expect(await calls()).toEqual([
      { status: 'rejected', reason: 'unknown_caller', member_id: null },
    ])
    const [msgs] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_messages where tenant_id = ${b.A.tenantId}`
    expect(msgs?.n).toBe(0)
    const [log] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot_voice.call_rejected' order by created_at desc limit 1`
    expect(log?.diff).toMatchObject({ reason: 'unknown_caller' })
    expect(JSON.stringify(log?.diff)).not.toContain(STRANGER.slice(-6))
  })

  it('persona del copiloto que nunca conectó su WhatsApp: no entra', async () => {
    const call = simCall(b, v, NOT_CONNECTED)
    const r = await call.pin('9152')
    expect(r.body.colgar).toBe(true)
    expect(r.body.respuesta).toContain('no está conectado')
    expect((await calls())[0]?.reason).toBe('not_recognized')
  })

  it('persona apagada en el panel: no entra aunque tenga PIN', async () => {
    await b.A.client.patch(`/v1/tenant/copilot/members/${ids.ana}`, { status: 'excluded' })
    const r = await simCall(b, v, ANA).pin('7305')
    expect(r.body.colgar).toBe(true)
    expect((await calls())[0]?.reason).toBe('excluded')
    await b.A.client.patch(`/v1/tenant/copilot/members/${ids.ana}`, { status: 'authorized' })
  })
})

describe('PIN personal', () => {
  it('sin PIN verificado no hay consultas (ni IA)', async () => {
    const call = simCall(b, v, LAURA)
    const init = await call.init()
    expect(init.body.dynamic_variables).toMatchObject({ autorizado: 'si', nombre: 'Laura' })
    const r = await call.ask('¿cuánto está el 406?')
    expect(r.body).toEqual({ respuesta: 'Primero dime tu PIN, por favor.', colgar: false })
    expect(b.copilot.runs).toHaveLength(0)
  })

  it('PIN incorrecto ×3: avisa los intentos, cuelga, bloquea 15 min y le escribe a la persona', async () => {
    const call = simCall(b, v, LAURA)
    expect((await call.pin('1111')).body).toEqual({
      respuesta: 'Ese PIN no es correcto. Te quedan 2 intentos.',
      colgar: false,
    })
    expect((await call.pin('2222')).body.respuesta).toContain('Te queda 1 intento')
    const third = await call.pin('3333')
    expect(third.body.colgar).toBe(true)
    expect(third.body.respuesta).toContain('bloqueé las llamadas')
    expect(b.provider.sent.some((s) => s.text?.includes('Se equivocaron 3 veces con tu PIN'))).toBe(
      true,
    )
    // Otra llamada con el PIN BUENO durante el bloqueo: no entra.
    const again = await simCall(b, v, LAURA).pin('4821')
    expect(again.body.colgar).toBe(true)
    expect(again.body.respuesta).toContain('bloqueadas unos minutos')
    const [log] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot_voice.pin_locked'`
    expect(log?.n).toBeGreaterThanOrEqual(1)
    // Pasados los 15 minutos, el PIN bueno entra.
    b.clock.advance(16 * 60_000)
    const later = await simCall(b, v, LAURA).pin('4821')
    expect(later.body).toEqual({ respuesta: 'Listo, Laura. ¿Qué necesitas?', colgar: false })
    expect(b.copilot.runs).toHaveLength(0)
  })

  it('el PIN de otra persona no sirve (cada PIN es de su dueño)', async () => {
    const r = await simCall(b, v, LAURA).pin('7305')
    expect(r.body.respuesta).toContain('no es correcto')
  })

  it('el PIN dicho con espacios o guiones también vale («4 8 2-1»)', async () => {
    const r = await simCall(b, v, LAURA).pin('4 8 2-1')
    expect(r.body.colgar).toBe(false)
  })
})

describe('webhooks autenticados', () => {
  const post = (path: string, headers: Record<string, string> = {}) =>
    b.t.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ conversation_id: 'x', caller_id: LAURA.slice(1), pin: '4821' }),
    })

  it('herramientas e inicio sin secreto, con uno equivocado o con el de OTRA inmobiliaria → 401', async () => {
    for (const path of [`${v.base}/tools/pin`, `${v.base}/tools/copiloto`, `${v.base}/init`]) {
      expect((await post(path)).status).toBe(401)
      expect((await post(path, { 'x-copilot-voice-secret': 'otro' })).status).toBe(401)
      expect((await post(path, { 'x-copilot-voice-secret': vB.secret })).status).toBe(401)
    }
    expect((await post('/webhooks/voice/elevenlabs/no-es-uuid/tools/pin')).status).toBe(401)
    expect(await calls()).toEqual([])
  })

  it('post-llamada sin firma, con firma de otro secreto o vencida → 401 y no toca nada', async () => {
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    expect((await call.hangup(60, null)).status).toBe(401)
    expect((await call.hangup(60, 't=1,v0=abc')).status).toBe(401)
    expect(
      (
        await call.hangup(
          60,
          `t=${Math.floor(b.clock.now().getTime() / 1000)},v0=${'0'.repeat(64)}`,
        )
      ).status,
    ).toBe(401)
    expect((await calls())[0]?.status).toBe('active')
    expect((await call.hangup(60)).status).toBe(200)
    expect((await calls())[0]?.status).toBe('ended')
  })

  it('una llamada que llega por OTRO número (phone_number_id distinto) no se atiende', async () => {
    const r = await simCall(b, v, LAURA, { calledNumber: '555000111' }).pin('4821')
    expect(r.body.colgar).toBe(true)
  })
})

describe('aislamiento entre inmobiliarias', () => {
  it('una persona de A que llama al número de B es desconocida para B (sin datos de A)', async () => {
    const call = simCall(b, vB, LAURA)
    const init = await call.init()
    expect(init.body.dynamic_variables.autorizado).toBe('no')
    expect((await call.pin('4821')).body.colgar).toBe(true)
    const [rowB] = await b.t.admin<{ reason: string; member_id: string | null }[]>`
      select reason, member_id from public.copilot_voice_calls where tenant_id = ${b.B.tenantId}`
    expect(rowB).toEqual({ reason: 'unknown_caller', member_id: null })
    expect(await calls()).toEqual([])
  })

  it('el panel de B no ve las llamadas, personas ni PIN de A', async () => {
    await simCall(b, v, LAURA).pin('4821')
    const st = await b.B.client.get<{ people: { name: string }[]; usage: { calls: number } }>(
      '/v1/tenant/copilot/voice',
    )
    expect(st.body.data.people.map((p) => p.name)).not.toContain('Laura Gómez')
    expect(st.body.data.usage.calls).toBe(0)
    const pin = await b.B.client.put(`/v1/tenant/copilot/voice/members/${ids.laura}/pin`, {})
    expect(pin.status).toBe(404)
  })
})

describe('interruptores y topes (efecto inmediato)', () => {
  it('copiloto general apagado o llamadas apagadas: cuelga con su motivo', async () => {
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    await b.A.client.put('/v1/tenant/copilot/settings', { enabled: false })
    const off = await call.ask('¿cuánto está el 406?')
    expect(off.body).toEqual({
      respuesta: expect.stringContaining('copiloto está apagado'),
      colgar: true,
    })
    await b.A.client.put('/v1/tenant/copilot/settings', { enabled: true })
    await b.t
      .su`update public.copilot_voice_settings set enabled = false where tenant_id = ${b.A.tenantId}`
    const r = await simCall(b, v, LAURA).pin('4821')
    expect(r.body.respuesta).toContain('llamadas al copiloto están apagadas')
  })

  it('tope de minutos del mes: aviso al acercarse y corte al llegar', async () => {
    await b.t
      .su`update public.copilot_voice_settings set monthly_minutes = 10 where tenant_id = ${b.A.tenantId}`
    await b.t.su`insert into public.copilot_voice_calls (tenant_id, conversation_id, status,
      started_at, ended_at, duration_secs) values (${b.A.tenantId}, 'vieja-1', 'ended',
      ${b.clock.now()}, ${b.clock.now()}, ${8 * 60 + 30})`
    const near = simCall(b, v, LAURA)
    const ok = await near.pin('4821')
    expect(ok.body.colgar).toBe(false)
    expect(ok.body.respuesta).toContain('Ojo: de las llamadas de este mes queda 1 minuto')
    b.clock.advance(2 * 60_000)
    const cut = await near.ask('¿cuánto está el 406?')
    expect(cut.body).toEqual({
      respuesta: expect.stringContaining('Se acabaron los minutos'),
      colgar: true,
    })
    const next = await simCall(b, v, ANA).init()
    expect(next.body.dynamic_variables.saludo).toContain('Se acabaron los minutos')
    expect(b.copilot.runs).toHaveLength(0)
  })

  it('tope por llamada: pasado el máximo, cuelga', async () => {
    const call = simCall(b, v, LAURA)
    await call.pin('4821')
    b.clock.advance(16 * 60_000)
    const r = await call.ask('¿cuánto está el 406?')
    expect(r.body).toEqual({ respuesta: expect.stringContaining('tiempo máximo'), colgar: true })
  })
})
