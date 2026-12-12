import type { AssistantVoiceConfig, VoiceChoice } from '@inmobiliaria/contracts'
import {
  createElevenLabsClient,
  ElevenLabsError,
  type ElevenLabsErrorCode,
  type Synthesis,
} from '../../integrations/elevenlabs/client'
import type { HttpFetch } from '../../integrations/http'
import { splitForVoice, type VoiceSplit } from './rules'

/*
 * Del texto de la respuesta al audio: separa lo que se puede hablar de lo que va en texto
 * (`rules.ts`) y sintetiza lo hablado con la voz elegida. Compartido por el envío real y el chat
 * de pruebas del panel. Nunca lanza: devuelve el motivo del fallo (sin detalles internos).
 */

export type SpeakResult =
  | { ok: true; split: VoiceSplit; audio: Synthesis; voice: VoiceChoice }
  | { ok: false; reason: 'nothing_to_say' }
  | { ok: false; reason: 'error'; code: ElevenLabsErrorCode }

export async function speakReply(
  deps: { fetch: HttpFetch; sleep: (ms: number) => Promise<void> },
  a: { key: string; config: AssistantVoiceConfig; voice: VoiceChoice; text: string },
): Promise<SpeakResult> {
  const split = splitForVoice(a.text, a.config.max_chars)
  if (!split.spoken) return { ok: false, reason: 'nothing_to_say' }
  try {
    const client = createElevenLabsClient(a.key, deps.fetch, { sleep: deps.sleep })
    const audio = await client.synthesize(split.spoken, a.voice.voice_id, a.config.model)
    return { ok: true, split, audio, voice: a.voice }
  } catch (err) {
    return {
      ok: false,
      reason: 'error',
      code: err instanceof ElevenLabsError ? err.code : 'unavailable',
    }
  }
}
