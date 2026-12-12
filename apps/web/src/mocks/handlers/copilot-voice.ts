import {
  type CopilotVoiceInput,
  type CopilotVoiceMissing,
  type CopilotVoicePerson,
  type CopilotVoiceState,
  copilotVoiceInputSchema,
  copilotVoicePinInputSchema,
  isWeakVoicePin,
} from '@inmobiliaria/contracts'
import { type HttpHandler, http } from 'msw'
import { apiError, json, requireAdmin, v1 } from './shared-b'

/*
 * Simulacro de «Llamadas de voz» del copiloto (panel en modo demo). Empieza a medio
 * configurar (falta el secreto de las herramientas, el aviso al colgar y los PIN) para que el
 * paso a paso se vea; «Probar» responde como el agente falso.
 */

const ID = '5b0c8f62-2f1e-4a55-9d1c-0f3f2c7a9e11'
const BASE = `http://localhost:4100/webhooks/voice/elevenlabs/${ID}`

let people: CopilotVoicePerson[] = [
  {
    id: '7d0f2c1a-1111-4000-8000-000000000001',
    name: 'Laura Gómez',
    phone: '+57 300 ••• 0001',
    canCall: true,
    pin: 'set',
    lockedUntil: null,
  },
  {
    id: '7d0f2c1a-1111-4000-8000-000000000002',
    name: 'Andrés Pérez',
    phone: '+57 300 ••• 0002',
    canCall: true,
    pin: 'none',
    lockedUntil: null,
  },
  {
    id: '7d0f2c1a-1111-4000-8000-000000000004',
    name: 'Carolina Pérez',
    phone: '+57 300 ••• 0004',
    canCall: false,
    pin: 'none',
    lockedUntil: null,
  },
]

let settings: CopilotVoiceInput = {
  enabled: true,
  agentId: 'agent_01jx2k7v9demo',
  phoneNumberId: '109876543210',
  displayNumber: '+573000000909',
  monthlyMinutes: 300,
  maxCallMinutes: 15,
  warnPercent: 80,
  rejectQrCalls: true,
}
let toolSecretSet = false
let postCallSecretSet = false
let lastTest: CopilotVoiceState['lastTest'] = null
let updatedAt: string | null = new Date().toISOString()

function state(): CopilotVoiceState {
  const missing: CopilotVoiceMissing[] = []
  if (!settings.agentId) missing.push('agent_id')
  if (!settings.phoneNumberId) missing.push('phone_number_id')
  if (!toolSecretSet) missing.push('tool_secret')
  if (!postCallSecretSet) missing.push('post_call_secret')
  if (!people.some((p) => p.canCall && p.pin !== 'none')) missing.push('no_pins')
  return {
    ...settings,
    elevenLabs: { connected: true, keyLast4: '9f3a' },
    toolSecretSet,
    postCallSecretSet,
    urls: { init: `${BASE}/init`, tools: `${BASE}/tools`, postCall: `${BASE}/post-call` },
    usage: { month: new Date().toISOString().slice(0, 7), usedSeconds: 47 * 60, calls: 18 },
    ready: settings.enabled && missing.length === 0,
    missing,
    lastTest,
    people,
    updatedAt,
  }
}

const randomPin = () => {
  for (;;) {
    const pin = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')
    if (!isWeakVoicePin(pin)) return pin
  }
}

export const copilotVoiceHandlers: HttpHandler[] = [
  http.get(v1('/tenant/copilot/voice'), () => requireAdmin() ?? json(state())),
  http.put(v1('/tenant/copilot/voice'), async ({ request }) => {
    const parsed = copilotVoiceInputSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Revisa los datos')
    const { postCallSecret, ...rest } = parsed.data
    settings = rest
    if (postCallSecret !== undefined) postCallSecretSet = Boolean(postCallSecret)
    updatedAt = new Date().toISOString()
    return json(state())
  }),
  http.post(v1('/tenant/copilot/voice/test'), () => {
    lastTest = {
      at: new Date().toISOString(),
      ok: true,
      message: 'Conectado al agente «Copiloto ARM».',
    }
    return json({ ok: true, message: lastTest.message, agentName: 'Copiloto ARM' })
  }),
  http.post(v1('/tenant/copilot/voice/tool-secret'), () => {
    toolSecretSet = true
    return json(
      { secret: 'Q2xhdmUtZGUtZGVtby1zb2xvLXBhcmEtZWwtcGFuZWw', header: 'x-copilot-voice-secret' },
      201,
    )
  }),
  http.put(v1('/tenant/copilot/voice/members/:id/pin'), async ({ params, request }) => {
    const parsed = copilotVoicePinInputSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'PIN no válido')
    const p = people.find((x) => x.id === params.id)
    if (!p) return apiError(404, 'NOT_FOUND', 'Persona no encontrada')
    people = people.map((x) => (x.id === p.id ? { ...x, pin: 'set', lockedUntil: null } : x))
    return json({ memberId: p.id, memberName: p.name, pin: parsed.data.pin ?? randomPin() })
  }),
  http.delete(v1('/tenant/copilot/voice/members/:id/pin'), ({ params }) => {
    people = people.map((x) => (x.id === params.id ? { ...x, pin: 'none' } : x))
    return json(state())
  }),
]
