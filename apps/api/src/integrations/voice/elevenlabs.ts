import { createHmac, timingSafeEqual } from 'node:crypto'
import { ELEVENLABS_BASE_URL } from '../elevenlabs/client'
import { type HttpFetch, request } from '../http'
import {
  VoiceAgentError,
  type VoiceAgentProvider,
  type VoicePostCall,
  type VoiceTurn,
} from './types'

/*
 * ElevenLabs Agents como agente de voz del copiloto:
 *   - Agente:        GET {base}/v1/convai/agents/{agent_id} con `xi-api-key`
 *       elevenlabs.io/docs/api-reference/agents/get
 *   - WhatsApp:      canal nativo (importar la cuenta de WhatsApp Business, asignar el agente,
 *       «Enable messaging» apagado = solo llamadas) elevenlabs.io/docs/eleven-agents/whatsapp
 *   - Herramientas:  «server tools» (webhook) con cabeceras secretas y parámetros ligados a
 *       variables de sistema (`system__caller_id`, `system__conversation_id`,
 *       `system__conversation_history`) elevenlabs.io/docs/agents-platform/customization/tools/server-tools
 *       y …/customization/personalization/dynamic-variables
 *   - Post-llamada:  `ElevenLabs-Signature: t=<unix>,v0=<hex>` = HMAC-SHA256(secreto,
 *       `<t>.<cuerpo crudo>`), tolerancia de 30 min; tipos `post_call_transcription`,
 *       `post_call_audio`, `call_initiation_failure`
 *       elevenlabs.io/docs/agents-platform/workflows/post-call-webhooks
 * Nunca se registra la clave ni la transcripción; los errores se traducen a códigos propios.
 */

/** Tolerancia del sello de tiempo de la firma (la del ejemplo oficial). */
export const ELEVENLABS_SIGNATURE_TOLERANCE_MS = 30 * 60_000

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Firma como la calcula ElevenLabs (también la usa el simulador de las pruebas). */
export function elevenLabsSignature(secret: string, rawBody: string, unixSeconds: number) {
  const hex = createHmac('sha256', secret).update(`${unixSeconds}.${rawBody}`).digest('hex')
  return `t=${unixSeconds},v0=${hex}`
}

export function verifyElevenLabsSignature(
  rawBody: string,
  header: string | undefined,
  secret: string,
  now: Date,
): boolean {
  if (!header || !secret) return false
  const parts = header.split(',').map((p) => p.trim())
  const t = Number(parts.find((p) => p.startsWith('t='))?.slice(2))
  if (!Number.isInteger(t) || t <= 0) return false
  if (Math.abs(now.getTime() - t * 1000) > ELEVENLABS_SIGNATURE_TOLERANCE_MS) return false
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex'))
  // Puede venir más de una firma `v0=` (rotación del secreto): basta una.
  return parts
    .filter((p) => p.startsWith('v0='))
    .some((p) => {
      const got = Buffer.from(p.slice(3))
      return got.length === expected.length && timingSafeEqual(got, expected)
    })
}

const roleOf = (r: unknown): VoiceTurn['role'] | null =>
  r === 'user' ? 'person' : r === 'agent' || r === 'assistant' ? 'agent' : null

/** Entradas `{role, message}` (transcripción y `system__conversation_history`). */
function turnsOf(list: unknown): VoiceTurn[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((e) => {
    const role = roleOf(obj(e).role)
    const text = str(obj(e).message) ?? str(obj(e).text) ?? str(obj(e).content)
    return role && text ? [{ role, text: text.slice(0, 2000) }] : []
  })
}

/**
 * `system__conversation_history` llega como JSON (texto u objeto) `{"x-elevenlabs-history": true,
 * "entries": [{role, message}…]}`; se aceptan también la lista sola. Lo que no se entienda = [].
 */
export function parseElevenLabsHistory(raw: unknown): VoiceTurn[] {
  let v = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return []
    }
  }
  if (Array.isArray(v)) return turnsOf(v)
  return turnsOf(obj(v).entries ?? obj(v).transcript)
}

export function parseElevenLabsPostCall(body: unknown): VoicePostCall {
  const root = obj(body)
  const data = obj(root.data)
  const meta = obj(data.metadata)
  const init = obj(data.conversation_initiation_client_data)
  const vars = obj(init.dynamic_variables)
  const type = str(root.type)
  const started = num(meta.start_time_unix_secs)
  return {
    kind:
      type === 'post_call_transcription'
        ? 'transcript'
        : type === 'call_initiation_failure'
          ? 'failed'
          : 'other',
    agentId: str(data.agent_id),
    conversationId: str(data.conversation_id),
    callerId: str(vars.system__caller_id) ?? str(obj(meta.phone_call).external_number),
    durationSecs: num(meta.call_duration_secs),
    startedAt: started ? new Date(started * 1000) : null,
    transcript: turnsOf(data.transcript),
  }
}

export function createElevenLabsVoiceAgent(fetchFn: HttpFetch): VoiceAgentProvider {
  return {
    kind: 'elevenlabs',
    async checkAgent(apiKey, agentId) {
      let res: Response
      try {
        res = await request(
          fetchFn,
          'ElevenLabs',
          `${ELEVENLABS_BASE_URL}/v1/convai/agents/${encodeURIComponent(agentId)}`,
          { headers: { 'xi-api-key': apiKey }, timeoutMs: 15_000 },
        )
      } catch {
        throw new VoiceAgentError('unavailable')
      }
      if (res.status === 401) throw new VoiceAgentError('invalid_key')
      if (res.status === 403) throw new VoiceAgentError('no_permission')
      if (res.status === 404 || res.status === 422) throw new VoiceAgentError('agent_not_found')
      if (!res.ok) throw new VoiceAgentError('unavailable')
      const body = obj(await res.json().catch(() => null))
      return { name: str(body.name)?.slice(0, 120) ?? null }
    },
    verifyPostCall: verifyElevenLabsSignature,
    parsePostCall: parseElevenLabsPostCall,
    parseHistory: parseElevenLabsHistory,
  }
}
