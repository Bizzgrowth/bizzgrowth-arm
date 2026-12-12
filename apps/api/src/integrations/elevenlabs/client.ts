import {
  VOICE_MODEL_IDS,
  type VoiceCatalog,
  type VoiceChoice,
  type VoiceGender,
  type VoiceModel,
} from '@inmobiliaria/contracts'
import { type HttpFetch, readLimited, request, UpstreamError } from '../http'

/*
 * Cliente de ElevenLabs. Documentación:
 *   - Texto a voz:  POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=…
 *       elevenlabs.io/docs/api-reference/text-to-speech/convert
 *   - Voces:        GET  https://api.elevenlabs.io/v2/voices (page_size ≤ 100, next_page_token)
 *       elevenlabs.io/docs/api-reference/voices/search
 *   - Suscripción:  GET  https://api.elevenlabs.io/v1/user/subscription
 *       elevenlabs.io/docs/api-reference/user/subscription/get
 *   - Autenticación: cabecera `xi-api-key` (elevenlabs.io/docs/api-reference/authentication)
 * Formato de salida `opus_48000_64` (Opus 48 kHz, 64 kbps): lo que WhatsApp usa para la nota de
 * voz. La documentación no dice si el Opus viene en contenedor OGG: se comprueba la firma `OggS`
 * de los bytes y, si no es OGG, el envío por Evolution lo convierte él (`encoding: true`) y el
 * de Meta cae a texto.
 * Nunca se registra la clave ni el texto; los errores se traducen a mensajes seguros.
 */

export const ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io'
export const ELEVENLABS_OUTPUT_FORMAT = 'opus_48000_64'
const MAX_AUDIO_BYTES = 4 * 1024 * 1024

export type ElevenLabsErrorCode =
  | 'invalid_key'
  | 'no_permission'
  | 'no_credits'
  | 'rate_limited'
  | 'unavailable'
  | 'rejected'

const MESSAGES: Record<ElevenLabsErrorCode, string> = {
  invalid_key: 'La clave de ElevenLabs no es válida: revísala o crea una nueva',
  no_permission:
    'La clave de ElevenLabs no tiene permisos suficientes (necesita texto a voz, ver voces y leer el usuario)',
  no_credits: 'Tu cuenta de ElevenLabs no tiene saldo (créditos) disponible',
  rate_limited: 'ElevenLabs está recibiendo demasiadas solicitudes: intenta en un momento',
  unavailable: 'ElevenLabs no respondió: intenta de nuevo en un momento',
  rejected: 'ElevenLabs rechazó la solicitud (voz o texto no válidos)',
}

export class ElevenLabsError extends Error {
  constructor(public readonly code: ElevenLabsErrorCode) {
    super(MESSAGES[code])
    this.name = 'ElevenLabsError'
  }
}

/** Traduce el estado y el cuerpo de ElevenLabs a un código seguro (sin detalles internos). */
function classify(status: number, body: unknown): ElevenLabsErrorCode {
  const detail = (body as { detail?: { status?: string } | string } | null)?.detail
  const code = typeof detail === 'object' && detail ? (detail.status ?? '') : ''
  if (code === 'quota_exceeded' || status === 402) return 'no_credits'
  if (code === 'missing_permissions') return 'no_permission'
  if (code === 'invalid_api_key' || status === 401) return 'invalid_key'
  if (status === 403) return 'no_permission'
  if (status === 429) return 'rate_limited'
  if (status >= 500 || status === 0) return 'unavailable'
  return 'rejected'
}

export interface Synthesis {
  data: Uint8Array
  /** Los bytes vienen en contenedor OGG (`OggS`): sirve tal cual como nota de voz. */
  ogg: boolean
  mime: string
}

export interface ElevenLabsClient {
  subscription(): Promise<VoiceCatalog['plan']>
  voices(): Promise<VoiceChoice[]>
  synthesize(text: string, voiceId: string, model: VoiceModel): Promise<Synthesis>
}

const isOgg = (b: Uint8Array) =>
  b.length > 4 && b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53

const GENDERS: Record<string, VoiceGender> = { female: 'female', male: 'male' }

interface RawVoice {
  voice_id?: string
  name?: string
  labels?: Record<string, string> | null
  preview_url?: string | null
  verified_languages?: { language?: string; accent?: string | null; preview_url?: string | null }[]
}

function mapVoice(v: RawVoice): VoiceChoice | null {
  if (!v.voice_id || !v.name) return null
  const spanish = v.verified_languages?.find((l) =>
    (l.language ?? '').toLowerCase().startsWith('es'),
  )
  const accent = v.labels?.accent ?? spanish?.accent ?? v.labels?.language ?? null
  const preview = v.preview_url ?? spanish?.preview_url ?? null
  return {
    voice_id: v.voice_id,
    name: v.name.slice(0, 120),
    gender: GENDERS[(v.labels?.gender ?? '').toLowerCase()] ?? 'unknown',
    accent: accent ? accent.slice(0, 60) : null,
    preview_url: preview && /^https:\/\//.test(preview) ? preview : null,
  }
}

export function createElevenLabsClient(
  apiKey: string,
  fetchFn: HttpFetch,
  opts: { sleep?: (ms: number) => Promise<void> } = {},
): ElevenLabsClient {
  const headers = { 'xi-api-key': apiKey }

  async function call(path: string, init: { json?: unknown; method?: string } = {}) {
    let attempt = 0
    for (;;) {
      try {
        const res = await request(fetchFn, 'ElevenLabs', `${ELEVENLABS_BASE_URL}${path}`, {
          headers,
          json: init.json,
          method: init.method,
          timeoutMs: 20_000,
        })
        if (res.ok) return res
        let body: unknown = null
        try {
          body = await res.json()
        } catch {
          body = null
        }
        const code = classify(res.status, body)
        if ((code === 'unavailable' || code === 'rate_limited') && attempt < 1) {
          attempt++
          await opts.sleep?.(600)
          continue
        }
        throw new ElevenLabsError(code)
      } catch (err) {
        if (err instanceof ElevenLabsError) throw err
        if (err instanceof UpstreamError && attempt < 1) {
          attempt++
          await opts.sleep?.(600)
          continue
        }
        throw new ElevenLabsError('unavailable')
      }
    }
  }

  return {
    async subscription() {
      const s = (await (await call('/v1/user/subscription')).json()) as {
        tier?: string
        status?: string
        character_count?: number
        character_limit?: number
        next_character_count_reset_unix?: number | null
      }
      const used = Math.max(0, Math.round(s.character_count ?? 0))
      const limit = Math.max(0, Math.round(s.character_limit ?? 0))
      return {
        tier: s.tier ?? 'desconocido',
        status: s.status ?? 'desconocido',
        creditsUsed: used,
        creditsLimit: limit,
        creditsLeft: limit - used,
        resetsAt: s.next_character_count_reset_unix
          ? new Date(s.next_character_count_reset_unix * 1000).toISOString()
          : null,
      }
    },

    async voices() {
      const out: VoiceChoice[] = []
      let token: string | null = null
      for (let page = 0; page < 5; page++) {
        const qs = new URLSearchParams({ page_size: '100', include_total_count: 'false' })
        if (token) qs.set('next_page_token', token)
        const body = (await (await call(`/v2/voices?${qs}`)).json()) as {
          voices?: RawVoice[]
          has_more?: boolean
          next_page_token?: string | null
        }
        for (const v of body.voices ?? []) {
          const m = mapVoice(v)
          if (m) out.push(m)
        }
        token = body.has_more ? (body.next_page_token ?? null) : null
        if (!token) break
      }
      return out
    },

    async synthesize(text, voiceId, model) {
      const modelId = VOICE_MODEL_IDS[model]
      const res = await call(
        `/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${ELEVENLABS_OUTPUT_FORMAT}`,
        {
          method: 'POST',
          json: {
            text,
            model_id: modelId,
            // `language_code` no lo admite multilingual_v2 (documentación): solo el modelo rápido.
            ...(model === 'economico' ? { language_code: 'es' } : {}),
          },
        },
      )
      const data = await readLimited(res, MAX_AUDIO_BYTES, () => new ElevenLabsError('rejected'))
      if (data.byteLength === 0) throw new ElevenLabsError('unavailable')
      const ogg = isOgg(data)
      return { data, ogg, mime: ogg ? 'audio/ogg' : 'audio/opus' }
    },
  }
}

/** Mensaje seguro para mostrar al usuario a partir de cualquier error del cliente. */
export function elevenLabsMessage(err: unknown): string {
  return err instanceof ElevenLabsError ? err.message : MESSAGES.unavailable
}
