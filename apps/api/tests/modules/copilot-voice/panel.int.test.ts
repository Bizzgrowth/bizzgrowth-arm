import type { CopilotVoiceState, CopilotVoiceTest } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFakeVoiceAgent } from '../../../src/integrations/voice/fake'
import { GENERIC_NOT_FOUND } from '../../../src/middleware/error-handler'
import { addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { cleanupTestData, type IntApp } from '../../support/int-app'
import {
  POST_CALL_SECRET,
  VOICE_AGENT,
  VOICE_DEFAULTS,
  VOICE_KEY,
  voiceSetup,
} from '../../support/voice-call'
import { addMember as addTeamMember } from '../users/team.test-helper'

/*
 * Configuración › Notificaciones › Copiloto del equipo › «Llamadas de voz»: qué falta,
 * guardar (validación, secretos que solo se escriben, auditoría sin secretos), «Probar» con el
 * agente falso, secreto de las herramientas (se ve una vez; rotarlo invalida el anterior), PIN
 * personal (se ve una vez, hash, sin PIN obvios), rechazo de llamadas en la línea por QR, permisos
 * (`settings:manage`: asesor 403, «solo lectura» 404) y aislamiento.
 */

const URL = '/v1/tenant/copilot/voice'
let b: CopilotBench
let laura = ''
const rejections: boolean[] = []

beforeAll(async () => {
  b = await copilotBench()
  b.provider.provider.setCallRejection = async (on: boolean) => {
    rejections.push(on)
  }
  laura = (
    await addMember(b.A.client, {
      name: 'Laura',
      phone: LAURA,
      lid: '201000000000401',
      canEdit: true,
    })
  ).id
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

describe('sin configurar: todo apagado y explicado', () => {
  it('GET: apagado, sin URLs y la lista de lo que falta', async () => {
    const res = await b.A.client.get<CopilotVoiceState>(URL)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      enabled: false,
      ready: false,
      urls: null,
      toolSecretSet: false,
      postCallSecretSet: false,
      monthlyMinutes: 300,
      maxCallMinutes: 15,
      rejectQrCalls: true,
      elevenLabs: { connected: false, keyLast4: null },
    })
    expect(res.body.data.missing).toEqual(
      expect.arrayContaining([
        'elevenlabs_key',
        'agent_id',
        'phone_number_id',
        'tool_secret',
        'no_pins',
      ]),
    )
    expect(res.body.data.people).toEqual([
      expect.objectContaining({
        name: 'Laura',
        canCall: true,
        pin: 'none',
        phone: expect.stringContaining('•'),
      }),
    ])
  })
})

describe('guardar', () => {
  it('valida cada campo (400 con el campo exacto)', async () => {
    const bad: [string, Record<string, unknown>][] = [
      ['agentId', { agentId: 'a b' }],
      ['phoneNumberId', { phoneNumberId: '+57 300' }],
      ['displayNumber', { displayNumber: '3001234567' }],
      ['monthlyMinutes', { monthlyMinutes: -1 }],
      ['maxCallMinutes', { maxCallMinutes: 0 }],
    ]
    for (const [field, patch] of bad) {
      const res = await b.A.client.put(URL, { ...VOICE_DEFAULTS, ...patch })
      expect(res.status, field).toBe(400)
      expect(JSON.stringify(res.body.error.details)).toContain(field)
    }
  })

  it('el secreto post-llamada solo se escribe: nunca vuelve ni queda en la auditoría', async () => {
    const res = await b.A.client.put<CopilotVoiceState>(URL, VOICE_DEFAULTS)
    expect(res.status).toBe(200)
    expect(res.body.data.postCallSecretSet).toBe(true)
    expect(JSON.stringify(res.body)).not.toContain(POST_CALL_SECRET)
    const [row] = await b.t.admin<{ post_call_secret_enc: string }[]>`
      select post_call_secret_enc from public.copilot_voice_settings where tenant_id = ${b.A.tenantId}`
    expect(row?.post_call_secret_enc).not.toContain(POST_CALL_SECRET)
    const [log] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot_voice.settings_updated' order by created_at desc limit 1`
    expect(log?.diff).toMatchObject({
      enabled: { from: false, to: true },
      postCallSignature: 'puesta',
    })
    expect(JSON.stringify(log?.diff)).not.toContain(POST_CALL_SECRET)
    // Guardar sin el campo lo conserva.
    const { postCallSecret: _omit, ...rest } = VOICE_DEFAULTS
    const again = await b.A.client.put<CopilotVoiceState>(URL, rest)
    expect(again.body.data.postCallSecretSet).toBe(true)
  })

  it('«Rechazar llamadas» se aplica en la línea por QR (al guardar la primera vez y al cambiarlo)', async () => {
    expect(rejections).toEqual([true])
    await b.A.client.put(URL, { ...VOICE_DEFAULTS, rejectQrCalls: false })
    await b.A.client.put(URL, { ...VOICE_DEFAULTS, rejectQrCalls: false })
    expect(rejections).toEqual([true, false])
  })
})

describe('secreto de las herramientas', () => {
  it('se ve una vez (no-store), nunca en el GET; rotarlo invalida el anterior', async () => {
    const first = await b.A.client.post<{ secret: string; header: string }>(`${URL}/tool-secret`)
    expect(first.status).toBe(201)
    expect(first.headers.get('cache-control')).toBe('no-store')
    expect(first.body.data.header).toBe('x-copilot-voice-secret')
    const st = await b.A.client.get<CopilotVoiceState>(URL)
    expect(st.body.data.toolSecretSet).toBe(true)
    expect(JSON.stringify(st.body)).not.toContain(first.body.data.secret)
    const init = st.body.data.urls?.init ?? ''
    const path = init.slice(init.indexOf('/webhooks/'))
    const call = (secret: string) =>
      b.t.app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-copilot-voice-secret': secret },
        body: JSON.stringify({ caller_id: '573009990003' }),
      })
    expect((await call(first.body.data.secret)).status).toBe(200)
    const second = await b.A.client.post<{ secret: string }>(`${URL}/tool-secret`)
    expect((await call(first.body.data.secret)).status).toBe(401)
    expect((await call(second.body.data.secret)).status).toBe(200)
  })
})

describe('«Probar»', () => {
  it('sin clave de ElevenLabs lo dice; con clave y agente: conectado', async () => {
    b.t.deps.integrations.voiceAgent = createFakeVoiceAgent({
      agents: { [VOICE_KEY]: { [VOICE_AGENT]: 'Copiloto Horizonte' } },
    }).provider
    const none = await b.A.client.post<CopilotVoiceTest>(`${URL}/test`)
    expect(none.body.data.ok).toBe(false)
    await b.A.client.put('/v1/integrations/elevenlabs', {
      enabled: true,
      secrets: { api_key: VOICE_KEY },
    })
    const ok = await b.A.client.post<CopilotVoiceTest>(`${URL}/test`)
    expect(ok.body.data).toEqual({
      ok: true,
      message: 'Conectado al agente «Copiloto Horizonte».',
      agentName: 'Copiloto Horizonte',
    })
    const st = await b.A.client.get<CopilotVoiceState>(URL)
    expect(st.body.data.lastTest).toMatchObject({ ok: true })
    expect(st.body.data.elevenLabs).toEqual({ connected: true, keyLast4: VOICE_KEY.slice(-4) })
  })

  it('agente que no existe o clave rechazada: mensaje claro, sin detalles del proveedor', async () => {
    await b.A.client.put(URL, { ...VOICE_DEFAULTS, agentId: 'agent_que_no_existe' })
    const nf = await b.A.client.post<CopilotVoiceTest>(`${URL}/test`)
    expect(nf.body.data).toMatchObject({
      ok: false,
      message: expect.stringContaining('No encontré ese agente'),
    })
    b.t.deps.integrations.voiceAgent = createFakeVoiceAgent({ fail: 'invalid_key' }).provider
    const bad = await b.A.client.post<CopilotVoiceTest>(`${URL}/test`)
    expect(bad.body.data.message).toContain('no es válida')
    await b.A.client.put(URL, VOICE_DEFAULTS)
  })
})

describe('PIN personal', () => {
  it('generado: 6 dígitos, se ve una vez, en la base solo el HMAC, auditado sin el PIN', async () => {
    const res = await b.A.client.put<{ pin: string; memberName: string }>(
      `${URL}/members/${laura}/pin`,
      {},
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.body.data.pin).toMatch(/^\d{6}$/)
    const [row] = await b.t.admin<{ pin_hash: string }[]>`
      select pin_hash from public.copilot_voice_pins where member_id = ${laura}`
    expect(row?.pin_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row?.pin_hash).not.toContain(res.body.data.pin)
    const logs = await b.t.admin<{ diff: unknown }[]>`
      select diff from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot_voice.pin_set'`
    expect(JSON.stringify(logs)).not.toContain(res.body.data.pin)
    const st = await b.A.client.get<CopilotVoiceState>(URL)
    expect(st.body.data.people[0]?.pin).toBe('set')
    expect(JSON.stringify(st.body)).not.toContain(res.body.data.pin)
  })

  it('PIN obvio o con letras → 400; quitarlo → «sin PIN»', async () => {
    for (const pin of ['1234', '0000', '98765', '12ab', '123']) {
      const res = await b.A.client.put(`${URL}/members/${laura}/pin`, { pin })
      expect(res.status, pin).toBe(400)
    }
    const del = await b.A.client.del<CopilotVoiceState>(`${URL}/members/${laura}/pin`)
    expect(del.body.data.people[0]?.pin).toBe('none')
  })

  it('con todo configurado y un PIN: «listo»', async () => {
    await voiceSetup(b, b.A)
    await b.A.client.put(`${URL}/members/${laura}/pin`, { pin: '4821' })
    const st = await b.A.client.get<CopilotVoiceState>(URL)
    expect(st.body.data.missing).toEqual([])
    expect(st.body.data.ready).toBe(true)
  })
})

describe('permisos y aislamiento', () => {
  it('asesor 403; «solo lectura» 404 genérico; persona de otra inmobiliaria 404', async () => {
    const agent = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'agent')
    const ro = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'read_only')
    for (const [client, denied] of [
      [agent.client, 403],
      [ro.client, 404],
    ] as const) {
      for (const res of [
        await client.get(URL),
        await client.put(URL, VOICE_DEFAULTS),
        await client.post(`${URL}/test`),
        await client.post(`${URL}/tool-secret`),
        await client.put(`${URL}/members/${laura}/pin`, {}),
        await client.del(`${URL}/members/${laura}/pin`),
      ]) {
        expect(res.status).toBe(denied)
        if (denied === 404) expect(res.body).toMatchObject(GENERIC_NOT_FOUND)
      }
    }
    expect((await b.B.client.put(`${URL}/members/${laura}/pin`, {})).status).toBe(404)
    expect((await b.B.client.del(`${URL}/members/${laura}/pin`)).status).toBe(404)
    const bState = await b.B.client.get<CopilotVoiceState>(URL)
    expect(bState.body.data.people).toEqual([])
  })
})
