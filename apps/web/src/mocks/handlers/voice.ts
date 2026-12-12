import {
  type AssistantTestVoice,
  type AssistantVoiceConfig,
  assistantVoiceConfigSchema,
  type VoiceCatalog,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, json, requireAdmin, v1 } from './shared-b'

/* Simulacro de la voz del Empleado IA (ElevenLabs) para el panel en modo demo. */

const voice = (
  voice_id: string,
  name: string,
  gender: 'female' | 'male',
  accent: string,
): VoiceCatalog['voices'][number] => ({
  voice_id,
  name,
  gender,
  accent,
  preview_url: `https://storage.googleapis.com/eleven-public-prod/premade/voices/${voice_id}/preview.mp3`,
})

export const MOCK_VOICE_CATALOG: VoiceCatalog = {
  plan: {
    tier: 'creator',
    status: 'active',
    creditsUsed: 18_420,
    creditsLimit: 100_000,
    creditsLeft: 81_580,
    resetsAt: new Date(Date.now() + 12 * 86_400_000).toISOString(),
  },
  voices: [
    voice('voz_valentina', 'Valentina', 'female', 'colombiano'),
    voice('voz_camilo', 'Camilo', 'male', 'colombiano (paisa)'),
    voice('voz_sofia', 'Sofía', 'female', 'latino neutro'),
    voice('voz_mateo', 'Mateo', 'male', 'latino neutro'),
    voice('voz_daniela', 'Daniela', 'female', 'colombiano (bogotano)'),
  ],
}

let config: AssistantVoiceConfig = assistantVoiceConfigSchema.parse({
  enabled: true,
  voices: MOCK_VOICE_CATALOG.voices.slice(0, 2),
  trigger: 'on_audio',
})
let updatedAt: string | null = null

/** Pitido corto (WAV 8 kHz) como data URI: el reproductor del chat de pruebas suena en el demo. */
export function mockVoiceAudio(): string {
  const rate = 8000
  const n = Math.round(rate * 0.6)
  const buf = new Uint8Array(44 + n)
  const v = new DataView(buf.buffer)
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + n, true)
  str(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate, true)
  v.setUint16(32, 1, true)
  v.setUint16(34, 8, true)
  str(36, 'data')
  v.setUint32(40, n, true)
  for (let i = 0; i < n; i++) {
    const env = Math.sin((Math.PI * i) / n)
    buf[44 + i] = 128 + Math.round(40 * env * Math.sin((2 * Math.PI * 440 * i) / rate))
  }
  let bin = ''
  for (const b of buf) bin += String.fromCharCode(b)
  return `data:audio/wav;base64,${btoa(bin)}`
}

/** Respuesta de voz del chat de pruebas (la voz queda fija mientras dura la sesión). */
export function mockTestVoice(text: string): AssistantTestVoice | null {
  if (!config.enabled) return null
  const chosen = config.voices[0]
  if (!chosen) return null
  const spoken = text.split(/(?<=[.!?])\s+/).filter((s) => !/[$\d]|https?:/.test(s))
  if (spoken.length === 0) {
    return {
      status: 'text_only',
      audio: null,
      mime: null,
      voiceName: null,
      transcript: null,
      textRest: null,
      message:
        'Todo el mensaje lleva datos (lista, enlace, precio, dirección o cita): sale por texto.',
    }
  }
  return {
    status: 'spoken',
    audio: mockVoiceAudio(),
    mime: 'audio/wav',
    voiceName: chosen.name,
    transcript: spoken.join(' '),
    textRest:
      text
        .split(/(?<=[.!?])\s+/)
        .filter((s) => /[$\d]|https?:/.test(s))
        .join('\n') || null,
    message: `Voz: ${chosen.name}`,
  }
}

export const voiceHandlers: HttpHandler[] = [
  http.get(v1('/assistant/voice'), async () => {
    await delay(200)
    const denied = requireAdmin()
    if (denied) return denied
    return json({ config, connected: true, keyLast4: 'k3Yz', updatedAt })
  }),
  http.put(v1('/assistant/voice'), async ({ request }) => {
    await delay(350)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = assistantVoiceConfigSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    if (parsed.data.enabled && parsed.data.voices.length === 0) {
      return apiError(
        400,
        'VALIDATION_ERROR',
        'Elige al menos una voz para activar las respuestas por voz',
      )
    }
    config = parsed.data
    updatedAt = new Date().toISOString()
    return json({ config, connected: true, keyLast4: 'k3Yz', updatedAt })
  }),
  http.get(v1('/assistant/voice/catalog'), async () => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    return json(MOCK_VOICE_CATALOG)
  }),
]
