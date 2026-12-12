import type { CopilotVoiceInput, CopilotVoiceState } from '@inmobiliaria/contracts'
import { elevenLabsSignature } from '../../src/integrations/voice/elevenlabs'
import { createFakeVoiceAgent } from '../../src/integrations/voice/fake'
import type { CopilotBench } from './copilot'

/*
 * SIMULADOR DE LLAMADAS DE WHATSAPP AL COPILOTO: hace lo que hará ElevenLabs con una llamada
 * real (webhook de inicio, herramientas `pin` y `copiloto` con la cabecera secreta y las variables
 * de sistema —quién llama, conversación, historial— y el webhook post-llamada firmado con HMAC),
 * contra la app completa. El agente de voz es el FALSO (no sale a Internet). Números ficticios.
 */

export const VOICE_KEY = 'el-clave-de-prueba-0001'
export const VOICE_AGENT = 'agent_prueba_copiloto'
export const PHONE_ID = '109876543210'
export const COPILOT_NUMBER = '+573000000909'
export const POST_CALL_SECRET = 'wsec_secreto_post_llamada_prueba'

export const VOICE_DEFAULTS: CopilotVoiceInput = {
  enabled: true,
  agentId: VOICE_AGENT,
  phoneNumberId: PHONE_ID,
  displayNumber: COPILOT_NUMBER,
  monthlyMinutes: 300,
  maxCallMinutes: 15,
  warnPercent: 80,
  rejectQrCalls: true,
  postCallSecret: POST_CALL_SECRET,
}

type Tenant = CopilotBench['A']

export interface VoiceSetup {
  id: string
  secret: string
  base: string
}

/** Deja una inmobiliaria lista para llamadas (clave, copiloto encendido, secreto y ajustes). */
export async function voiceSetup(
  b: CopilotBench,
  tenant: Tenant,
  over: Partial<CopilotVoiceInput> = {},
): Promise<VoiceSetup> {
  b.t.deps.integrations.voiceAgent = createFakeVoiceAgent({
    agents: { [VOICE_KEY]: { [VOICE_AGENT]: 'Copiloto de prueba' } },
  }).provider
  const key = await tenant.client.put('/v1/integrations/elevenlabs', {
    enabled: true,
    secrets: { api_key: VOICE_KEY },
  })
  if (key.status !== 200) throw new Error(JSON.stringify(key.body))
  await tenant.client.put('/v1/tenant/copilot/settings', { enabled: true })
  const sec = await tenant.client.post<{ secret: string }>('/v1/tenant/copilot/voice/tool-secret')
  if (sec.status !== 201) throw new Error(JSON.stringify(sec.body))
  const put = await tenant.client.put<CopilotVoiceState>('/v1/tenant/copilot/voice', {
    ...VOICE_DEFAULTS,
    ...over,
  })
  if (put.status !== 200) throw new Error(JSON.stringify(put.body))
  const init = put.body.data.urls?.init ?? ''
  const id = init.split('/').at(-2) ?? ''
  return { id, secret: sec.body.data.secret, base: `/webhooks/voice/elevenlabs/${id}` }
}

export async function setPin(tenant: Tenant, memberId: string, pin: string) {
  const res = await tenant.client.put(`/v1/tenant/copilot/voice/members/${memberId}/pin`, { pin })
  if (res.status !== 200) throw new Error(JSON.stringify(res.body))
}

let convSeq = 0

/** Una llamada simulada: lo que la persona dice y lo que el agente de voz manda a las herramientas. */
export function simCall(
  b: CopilotBench,
  v: VoiceSetup,
  caller: string,
  o: { secret?: string; calledNumber?: string } = {},
) {
  const conversation = `conv_prueba_${++convSeq}_${Date.now()}`
  const history: { role: 'user' | 'agent'; message: string }[] = []
  const headers = () => ({
    'content-type': 'application/json',
    'x-copilot-voice-secret': o.secret ?? v.secret,
  })
  const base = {
    conversation_id: conversation,
    caller_id: caller.replace(/^\+/, ''),
    called_number: o.calledNumber ?? PHONE_ID,
  }
  async function post<T>(path: string, body: unknown) {
    const res = await b.t.app.request(`${v.base}${path}`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    })
    const text = await res.text()
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T }
  }
  type Reply = { respuesta: string; colgar: boolean }
  const heard = (spoken: string) => history.push({ role: 'user', message: spoken })
  const said = (r: { status: number; body: Reply }) => {
    if (r.status === 200 && r.body?.respuesta)
      history.push({ role: 'agent', message: r.body.respuesta })
    return r
  }
  return {
    conversation,
    history,
    init: () =>
      post<{ type: string; dynamic_variables: Record<string, string> }>('/init', {
        caller_id: base.caller_id,
        called_number: base.called_number,
        conversation_id: conversation,
        agent_id: VOICE_AGENT,
      }),
    /** La persona dice el PIN (`spoken` = lo que oyó el agente) y el agente llama a `pin`. */
    pin: async (pin: string, spoken = `mi pin es ${pin.split('').join(' ')}`) => {
      heard(spoken)
      return said(await post<Reply>('/tools/pin', { ...base, pin }))
    },
    /** La persona habla y el agente llama a `copiloto` (pedido = lo que entendió el modelo). */
    ask: async (pedido: string, spoken = pedido) => {
      heard(spoken)
      return said(
        await post<Reply>('/tools/copiloto', {
          ...base,
          pedido,
          historial: JSON.stringify({ 'x-elevenlabs-history': true, entries: history }),
        }),
      )
    },
    /** Al colgar: webhook post-llamada firmado como ElevenLabs (o con la firma que se indique). */
    hangup: async (durationSecs: number, sig?: string | null) => {
      const now = b.clock.now()
      const raw = JSON.stringify({
        type: 'post_call_transcription',
        event_timestamp: Math.floor(now.getTime() / 1000),
        data: {
          agent_id: VOICE_AGENT,
          conversation_id: conversation,
          status: 'done',
          transcript: history.map((h) => ({ role: h.role, message: h.message })),
          metadata: {
            start_time_unix_secs: Math.floor(now.getTime() / 1000) - durationSecs,
            call_duration_secs: durationSecs,
          },
          conversation_initiation_client_data: {
            dynamic_variables: { system__caller_id: base.caller_id },
          },
        },
      })
      const signature =
        sig === undefined
          ? elevenLabsSignature(POST_CALL_SECRET, raw, Math.floor(now.getTime() / 1000))
          : sig
      const res = await b.t.app.request(`${v.base}/post-call`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(signature ? { 'elevenlabs-signature': signature } : {}),
        },
        body: raw,
      })
      return { status: res.status }
    },
  }
}
