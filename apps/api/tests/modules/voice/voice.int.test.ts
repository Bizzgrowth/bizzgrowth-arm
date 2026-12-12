import type { AssistantVoiceConfig, IntegrationTestResult } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeFetch,
  fakeProvider,
  jsonResponse,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import type { InboundMessage } from '../../../src/integrations/whatsapp'
import { GENERIC_NOT_FOUND } from '../../../src/middleware/error-handler'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Voz del Empleado IA (ElevenLabs SIMULADO: ninguna prueba toca la red).
 * Conector (clave cifrada, nunca devuelta, probar con éxito y con error), voz fija por cliente,
 * cuándo hablar, texto obligatorio para precios/enlaces, sin saldo → texto + un aviso por día y
 * aislamiento entre inmobiliarias.
 */

const KEY = 'sk_prueba_clave_secreta_9f3a'
const OGG = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4])
const CLIENT = '+573004441911'

const VOICES = [
  {
    voice_id: 'voz_valentina',
    name: 'Valentina',
    labels: { gender: 'female', accent: 'colombiano' },
    preview_url: 'https://cdn.test/v/valentina.mp3',
  },
  {
    voice_id: 'voz_camilo',
    name: 'Camilo',
    labels: { gender: 'male', accent: 'paisa' },
    preview_url: 'https://cdn.test/v/camilo.mp3',
  },
]
const choice = (v: (typeof VOICES)[number]) => ({
  voice_id: v.voice_id,
  name: v.name,
  gender: v.labels.gender as 'female' | 'male',
  accent: v.labels.accent,
  preview_url: v.preview_url,
})

let ttsStatus = 200
let ttsBody: unknown = null
let subscriptionStatus = 200
const http = fakeFetch(
  (r) =>
    r.url === 'https://api.elevenlabs.io/v1/user/subscription'
      ? subscriptionStatus === 200
        ? jsonResponse({
            tier: 'creator',
            status: 'active',
            character_count: 1200,
            character_limit: 100000,
            next_character_count_reset_unix: 1796000000,
          })
        : jsonResponse(
            { detail: { status: 'invalid_api_key', message: `clave ${KEY} inválida` } },
            subscriptionStatus,
          )
      : null,
  (r) =>
    r.url.startsWith('https://api.elevenlabs.io/v2/voices')
      ? jsonResponse({ voices: VOICES, has_more: false })
      : null,
  (r) =>
    r.url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/')
      ? ttsStatus === 200
        ? new Response(OGG, { status: 200, headers: { 'content-type': 'audio/ogg' } })
        : jsonResponse(ttsBody, ttsStatus)
      : null,
)
const provider = fakeProvider('evolution')
let reply = 'Hola, con gusto te ayudo.'
const ai = fakeAi(() => ({ reply_text: reply }))
const clock = testClock()
let t: TestApp
let admin: Client
let agent: Client
let A: { tenantId: string; channelId: string }
let B: { tenantId: string; client: Client }
let seq = 0

const ttsCalls = () => http.calls.filter((c) => c.url.includes('/v1/text-to-speech/'))
const voiceOf = (url: string) => /text-to-speech\/([^?]+)/.exec(url)?.[1]
const voiceNotes = () => provider.sent.filter((s) => s.kind === 'media' && s.media?.voice)

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `T191-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Voz',
    timestamp: new Date(),
  }
}

/** Un turno completo; `audio` = el cliente mandó una nota de voz (se marca su mensaje). */
async function turn(text: string, opts: { audio?: boolean } = {}) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  if (opts.audio) {
    await t.admin`update public.messages set kind = 'voice', media_type = 'audio'
      where tenant_id = ${A.tenantId} and role = 'user'
        and created_at = (select max(created_at) from public.messages where tenant_id = ${A.tenantId} and role = 'user')`
  }
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

async function setVoice(over: Partial<AssistantVoiceConfig> = {}) {
  const r = await admin.put('/v1/assistant/voice', {
    enabled: true,
    model: 'economico',
    voices: VOICES.map(choice),
    assignment: 'per_chat',
    trigger: 'always',
    percent: 50,
    max_chars: 400,
    ...over,
  })
  expect(r.status).toBe(200)
}

beforeAll(async () => {
  t = await buildTestApp({ fetch: http.fetch, provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  admin = a.client
  agent = (await addMember(t as unknown as IntApp, admin, 'agent')).client
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
  B = { tenantId: b.tenantId, client: b.client }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  http.calls.splice(0)
  ttsStatus = 200
  subscriptionStatus = 200
  reply = 'Hola, con gusto te ayudo.'
  t.queue.clear()
})

describe('conector ElevenLabs', () => {
  it('guarda la clave cifrada y nunca la devuelve (solo «configurada» y los últimos 4)', async () => {
    const put = await admin.put<{
      configured: boolean
      secretsSet: string[]
      config: Record<string, unknown>
    }>('/v1/integrations/elevenlabs', { enabled: true, secrets: { api_key: KEY } })
    expect(put.status).toBe(200)
    expect(put.body.data).toMatchObject({
      configured: true,
      secretsSet: ['api_key'],
      config: { key_last4: '9f3a' },
    })
    const all =
      JSON.stringify(put.body) +
      JSON.stringify((await admin.get('/v1/integrations')).body) +
      JSON.stringify((await admin.get('/v1/assistant/voice')).body)
    expect(all).not.toContain(KEY)
    const [row] = await t.admin<{ secrets_encrypted: string }[]>`
      select secrets_encrypted from public.integration_settings where tenant_id = ${A.tenantId} and kind = 'elevenlabs'`
    expect(row?.secrets_encrypted).toMatch(/^v1\./)
    expect(row?.secrets_encrypted).not.toContain(KEY)
    const state = await admin.get<{ connected: boolean; keyLast4: string }>('/v1/assistant/voice')
    expect(state.body.data).toMatchObject({ connected: true, keyLast4: '9f3a' })
  })

  it('«Probar» muestra el plan, el saldo y las voces de la cuenta', async () => {
    const r = await admin.post<IntegrationTestResult>('/v1/integrations/elevenlabs/test')
    expect(r.body.data.ok).toBe(true)
    expect(r.body.data.voice?.plan).toMatchObject({
      tier: 'creator',
      creditsUsed: 1200,
      creditsLimit: 100000,
      creditsLeft: 98800,
    })
    expect(r.body.data.voice?.voices.map((v) => v.name)).toEqual(['Valentina', 'Camilo'])
    expect(r.body.data.voice?.voices[0]).toMatchObject({
      gender: 'female',
      accent: 'colombiano',
      preview_url: 'https://cdn.test/v/valentina.mp3',
    })
    const cat = await admin.get<{ voices: unknown[] }>('/v1/assistant/voice/catalog')
    expect(cat.status).toBe(200)
    expect(cat.body.data.voices).toHaveLength(2)
    // Se autentica con la cabecera oficial.
    expect(http.calls.every((c) => c.headers['xi-api-key'] === KEY)).toBe(true)
  })

  it('clave inválida: mensaje claro, sin filtrar la clave ni el cuerpo de ElevenLabs', async () => {
    subscriptionStatus = 401
    const r = await admin.post<IntegrationTestResult>('/v1/integrations/elevenlabs/test')
    expect(r.body.data.ok).toBe(false)
    expect(r.body.data.message).toContain('no es válida')
    expect(JSON.stringify(r.body)).not.toContain(KEY)
    const cat = await admin.get('/v1/assistant/voice/catalog')
    expect(cat.status).toBe(502)
    expect(JSON.stringify(cat.body)).not.toContain(KEY)
  })

  it('solo el administrador ve y edita la voz (asesor: 404 genérico)', async () => {
    for (const [m, u] of [
      ['GET', '/v1/assistant/voice'],
      ['GET', '/v1/assistant/voice/catalog'],
      ['PUT', '/v1/assistant/voice'],
    ] as const) {
      const r = await agent.call(m, u, m === 'PUT' ? { json: {} } : {})
      expect(r.status, `${m} ${u}`).toBe(404)
      expect(r.body).toMatchObject(GENERIC_NOT_FOUND)
    }
    const put = await agent.put('/v1/integrations/elevenlabs', {
      enabled: true,
      secrets: { api_key: 'x'.repeat(12) },
    })
    expect(put.status).toBe(404)
  })

  it('no se activa sin voces', async () => {
    const r = await admin.put('/v1/assistant/voice', { enabled: true, voices: [] })
    expect(r.status).toBe(400)
  })
})

describe('respuestas por voz', () => {
  it('una voz por chat: asignada al azar y FIJA (dos turnos y una conversación nueva)', async () => {
    await setVoice({ assignment: 'per_chat', trigger: 'always' })
    await turn('hola')
    expect(voiceNotes()).toHaveLength(1)
    const first = voiceOf(ttsCalls()[0]?.url ?? '')
    expect(['voz_valentina', 'voz_camilo']).toContain(first)
    // Opus 48 kHz y modelo económico.
    expect(ttsCalls()[0]?.url).toContain('output_format=opus_48000_64')
    expect(ttsCalls()[0]?.json).toMatchObject({
      model_id: 'eleven_flash_v2_5',
      text: 'Hola, con gusto te ayudo.',
    })
    await turn('¿y qué más?')
    expect(voiceOf(ttsCalls()[1]?.url ?? '')).toBe(first)
    // Conversación NUEVA del mismo cliente: misma voz.
    await t.admin`delete from public.conversations where tenant_id = ${A.tenantId}`
    await turn('volví')
    expect(voiceOf(ttsCalls()[2]?.url ?? '')).toBe(first)
    const rows = await t.admin<
      { voice_id: string }[]
    >`select voice_id from public.lead_voices where tenant_id = ${A.tenantId}`
    expect(rows).toHaveLength(1)
    expect(rows[0]?.voice_id).toBe(first)
    // Si la voz sale del grupo se reasigna una nueva y queda fija.
    const other = VOICES.find((v) => v.voice_id !== first)
    if (!other) throw new Error('sin otra voz')
    await setVoice({ voices: [choice(other)] })
    await turn('otra vez')
    expect(voiceOf(ttsCalls()[3]?.url ?? '')).toBe(other.voice_id)
    await setVoice()
    await turn('y de nuevo')
    expect(voiceOf(ttsCalls()[4]?.url ?? '')).toBe(other.voice_id)
  })

  it('«una voz para todos»: siempre la primera del grupo', async () => {
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    await setVoice({ assignment: 'shared', trigger: 'always' })
    await turn('hola')
    await turn('hola de nuevo')
    expect(ttsCalls().map((c) => voiceOf(c.url))).toEqual(['voz_valentina', 'voz_valentina'])
  })

  it('el audio y su transcripción quedan en la conversación como saliente (la IA lee el texto)', async () => {
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    await setVoice({ trigger: 'always' })
    await turn('hola')
    const [m] = await t.admin<
      {
        kind: string
        content: string
        delivery_status: string
        media: { voice: boolean; transcript: string; url: string }
      }[]
    >`
      select kind, content, delivery_status, media from public.messages
      where tenant_id = ${A.tenantId} and role = 'assistant' order by created_at desc limit 1`
    expect(m).toMatchObject({
      kind: 'voice',
      content: 'Hola, con gusto te ayudo.',
      delivery_status: 'sent',
    })
    expect(m?.media).toMatchObject({ voice: true, transcript: 'Hola, con gusto te ayudo.' })
    expect(m?.media.url).toMatch(/^\/media\//)
    expect(provider.texts()).toEqual([])
  })

  it('«cuando el cliente manda audio»: texto si escribe, voz si manda audio', async () => {
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    await setVoice({ trigger: 'on_audio' })
    await turn('hola por escrito')
    expect(voiceNotes()).toHaveLength(0)
    expect(provider.texts()).toHaveLength(1)
    provider.clear()
    await turn('te mando un audio', { audio: true })
    expect(voiceNotes()).toHaveLength(1)
    expect(provider.texts()).toHaveLength(0)
  })

  it('porcentaje: 100 % siempre habla; apagado nunca', async () => {
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    await setVoice({ trigger: 'percent', percent: 100 })
    await turn('uno')
    expect(voiceNotes()).toHaveLength(1)
    provider.clear()
    await setVoice({ trigger: 'off' })
    await turn('dos')
    expect(voiceNotes()).toHaveLength(0)
    expect(provider.texts()).toHaveLength(1)
  })

  it('precios, enlaces y listas van SIEMPRE por texto; lo conversacional va en el audio', async () => {
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    await setVoice({ trigger: 'always' })
    reply =
      'Claro que sí, con gusto. El apartamento cuesta $431.290.000.\nMira la ficha: https://horizonte.test/p/302'
    await turn('precio del 302')
    expect(voiceNotes()).toHaveLength(1)
    expect(ttsCalls()[0]?.json).toMatchObject({ text: 'Claro que sí, con gusto.' })
    expect(provider.texts().join('\n')).toContain('$431.290.000')
    expect(provider.texts().join('\n')).toContain('https://horizonte.test/p/302')
    // Todo con datos: ni siquiera se llama a ElevenLabs.
    provider.clear()
    http.calls.splice(0)
    reply = '- Casa 1: $300.000.000\n- Casa 2: $350.000.000'
    await turn('lista')
    expect(voiceNotes()).toHaveLength(0)
    expect(ttsCalls()).toHaveLength(0)
    expect(provider.texts()).toHaveLength(1)
  })

  it('sin saldo: sale el texto normal y se avisa al equipo UNA vez al día', async () => {
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    await setVoice({ trigger: 'always' })
    await t.admin`update public.assistant_voice set last_failure_alert_on = null where tenant_id = ${A.tenantId}`
    await t.admin`delete from public.monitor_process_logs where tenant_id = ${A.tenantId} and step = 'ai_alert'`
    ttsStatus = 401
    ttsBody = { detail: { status: 'quota_exceeded', message: 'sin créditos' } }
    await turn('hola')
    await turn('hola otra vez')
    expect(voiceNotes()).toHaveLength(0)
    expect(provider.texts()).toEqual(['Hola, con gusto te ayudo.', 'Hola, con gusto te ayudo.'])
    const alerts = await t.admin<{ details: { event: string } }[]>`
      select details from public.monitor_process_logs where tenant_id = ${A.tenantId} and step = 'ai_alert'`
    expect(alerts.filter((a) => a.details.event === 'voice_failure')).toHaveLength(1)
    const [day] = await t.admin<
      { d: string | null }[]
    >`select last_failure_alert_on::text as d from public.assistant_voice where tenant_id = ${A.tenantId}`
    expect(day?.d).toBeTruthy()
  })

  it('aislamiento: otra inmobiliaria no ve la voz, la clave ni las voces fijas', async () => {
    const st = await B.client.get<{
      connected: boolean
      config: { enabled: boolean; voices: unknown[] }
    }>('/v1/assistant/voice')
    expect(st.body.data.connected).toBe(false)
    expect(st.body.data.config).toMatchObject({ enabled: false, voices: [] })
    const cat = await B.client.get('/v1/assistant/voice/catalog')
    expect(cat.status).toBe(503)
    const [n] = await t.admin<
      { n: number }[]
    >`select count(*)::int as n from public.lead_voices where tenant_id = ${B.tenantId}`
    expect(n?.n).toBe(0)
  })
})
