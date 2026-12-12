import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  createElevenLabsVoiceAgent,
  elevenLabsSignature,
  parseElevenLabsHistory,
  parseElevenLabsPostCall,
  verifyElevenLabsSignature,
} from '../../../src/integrations/voice/elevenlabs'
import { createFakeVoiceAgent } from '../../../src/integrations/voice/fake'
import { VoiceAgentError } from '../../../src/integrations/voice/types'

/*
 * Proveedor del agente de voz (ElevenLabs Agents): firma del webhook post-llamada
 * (`ElevenLabs-Signature: t=…,v0=…`, HMAC-SHA256 de `t.cuerpo`, 30 min de tolerancia), lectura de
 * la transcripción y del historial de la conversación, y «Probar» (GET del agente con `xi-api-key`).
 */

const SECRET = 'wsec_prueba'
const NOW = new Date('2026-12-06T15:00:00Z')
const T = Math.floor(NOW.getTime() / 1000)

describe('firma del webhook post-llamada', () => {
  const body = '{"type":"post_call_transcription"}'

  it('vale con el secreto correcto y dentro de la tolerancia', () => {
    expect(verifyElevenLabsSignature(body, elevenLabsSignature(SECRET, body, T), SECRET, NOW)).toBe(
      true,
    )
    expect(
      verifyElevenLabsSignature(body, elevenLabsSignature(SECRET, body, T - 29 * 60), SECRET, NOW),
    ).toBe(true)
  })

  it('no vale: sin cabecera, otro secreto, cuerpo cambiado, vencida o del futuro lejano', () => {
    expect(verifyElevenLabsSignature(body, undefined, SECRET, NOW)).toBe(false)
    expect(verifyElevenLabsSignature(body, elevenLabsSignature('otro', body, T), SECRET, NOW)).toBe(
      false,
    )
    expect(
      verifyElevenLabsSignature(`${body} `, elevenLabsSignature(SECRET, body, T), SECRET, NOW),
    ).toBe(false)
    expect(
      verifyElevenLabsSignature(body, elevenLabsSignature(SECRET, body, T - 31 * 60), SECRET, NOW),
    ).toBe(false)
    expect(
      verifyElevenLabsSignature(body, elevenLabsSignature(SECRET, body, T + 31 * 60), SECRET, NOW),
    ).toBe(false)
    expect(verifyElevenLabsSignature(body, 'v0=abc', SECRET, NOW)).toBe(false)
  })

  it('con dos firmas (rotación del secreto) basta una', () => {
    const good = elevenLabsSignature(SECRET, body, T).split(',')[1]
    expect(
      verifyElevenLabsSignature(body, `t=${T},v0=${'0'.repeat(64)},${good}`, SECRET, NOW),
    ).toBe(true)
  })
})

describe('transcripción e historial', () => {
  const entries = [
    { role: 'agent', message: 'Hola, dime tu PIN.' },
    { role: 'user', message: 'cuatro ocho dos uno' },
    { role: 'tool', tool_requests: [] },
    { role: 'user', message: '  ' },
  ]

  it('el historial llega como texto JSON, objeto o lista', () => {
    const want = [
      { role: 'agent', text: 'Hola, dime tu PIN.' },
      { role: 'person', text: 'cuatro ocho dos uno' },
    ]
    expect(
      parseElevenLabsHistory(JSON.stringify({ 'x-elevenlabs-history': true, entries })),
    ).toEqual(want)
    expect(parseElevenLabsHistory({ entries })).toEqual(want)
    expect(parseElevenLabsHistory(entries)).toEqual(want)
    expect(parseElevenLabsHistory('no es json')).toEqual([])
    expect(parseElevenLabsHistory(undefined)).toEqual([])
  })

  it('post-llamada: tipo, conversación, quién llamó, duración y transcripción', () => {
    const ev = parseElevenLabsPostCall({
      type: 'post_call_transcription',
      data: {
        agent_id: 'agent_1',
        conversation_id: 'conv_1',
        transcript: entries,
        metadata: { start_time_unix_secs: T, call_duration_secs: 95 },
        conversation_initiation_client_data: { dynamic_variables: { system__caller_id: '57300' } },
      },
    })
    expect(ev).toEqual({
      kind: 'transcript',
      agentId: 'agent_1',
      conversationId: 'conv_1',
      callerId: '57300',
      durationSecs: 95,
      startedAt: new Date(T * 1000),
      transcript: [
        { role: 'agent', text: 'Hola, dime tu PIN.' },
        { role: 'person', text: 'cuatro ocho dos uno' },
      ],
    })
    expect(parseElevenLabsPostCall({ type: 'post_call_audio', data: {} }).kind).toBe('other')
    expect(parseElevenLabsPostCall({ type: 'call_initiation_failure', data: {} }).kind).toBe(
      'failed',
    )
  })
})

describe('«Probar»: GET del agente', () => {
  const agent = (status: number, body: unknown = { agent_id: 'agent_1', name: 'Copiloto' }) => {
    const f = fakeFetch((req) =>
      req.url === 'https://api.elevenlabs.io/v1/convai/agents/agent_1'
        ? jsonResponse(body, status)
        : null,
    )
    return { a: createElevenLabsVoiceAgent(f.fetch), calls: f.calls }
  }

  it('200: nombre del agente, con la clave en `xi-api-key`', async () => {
    const { a, calls } = agent(200)
    expect(await a.checkAgent('clave', 'agent_1')).toEqual({ name: 'Copiloto' })
    expect(calls[0]?.headers['xi-api-key']).toBe('clave')
  })

  it('401 / 403 / 404 / 500 → códigos propios', async () => {
    for (const [status, code] of [
      [401, 'invalid_key'],
      [403, 'no_permission'],
      [404, 'agent_not_found'],
      [500, 'unavailable'],
    ] as const) {
      const { a } = agent(status, { detail: 'secreto interno' })
      await expect(a.checkAgent('clave', 'agent_1')).rejects.toEqual(new VoiceAgentError(code))
    }
  })

  it('el agente falso responde igual sin salir a Internet', async () => {
    const fake = createFakeVoiceAgent({ agents: { k: { agent_1: 'Falso' } } })
    expect(await fake.provider.checkAgent('k', 'agent_1')).toEqual({ name: 'Falso' })
    await expect(fake.provider.checkAgent('otra', 'agent_1')).rejects.toBeInstanceOf(
      VoiceAgentError,
    )
    expect(fake.checks).toHaveLength(2)
  })
})
