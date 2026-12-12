import type { AssistantTestVoice, VoiceChoice } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { assistantVoice } from '../../db/schema'
import type { Scope } from '../../lib/scope'
import type { TestSession } from '../assistant/test-session'
import { type PickFn, pickVoice } from './assign'
import { elevenLabsKey, parseVoiceConfig } from './config'
import { rollOf, shouldSpeak } from './rules'
import { speakReply } from './speak'

/*
 * La respuesta de voz en el chat de pruebas del Empleado IA: se genera DE VERDAD con la
 * clave del cliente (consume sus créditos) y vuelve como audio (data URI) para el reproductor, con
 * la voz usada y la transcripción. La voz de la sesión de prueba queda fija mientras dure (igual
 * que la de un cliente real). No guarda nada en el CRM.
 */

type Deps = Pick<AppDeps, 'data' | 'env' | 'cipher' | 'integrations'>

const NO_KEY =
  'Para probar la voz conecta tu cuenta de ElevenLabs en Conectores › Integraciones (clave de API) y vuelve a intentarlo.'

const idle = (status: AssistantTestVoice['status'], message: string): AssistantTestVoice => ({
  status,
  audio: null,
  mime: null,
  voiceName: null,
  transcript: null,
  textRest: null,
  message,
})

export async function testVoiceReply(
  deps: Deps,
  scope: Scope,
  a: { session: TestSession; text: string; force: boolean; pick?: PickFn },
): Promise<AssistantTestVoice | null> {
  const tenantId = scope.auth.tenant.id
  const [row] = await scope.db.read((tx) =>
    tx.select().from(assistantVoice).where(eq(assistantVoice.tenantId, tenantId)),
  )
  const config = parseVoiceConfig(row?.config)
  if (!config.enabled && !a.force) return null
  const key = await elevenLabsKey(deps, tenantId)
  if (!key) return idle('no_key', NO_KEY)
  if (config.voices.length === 0) {
    return idle('off', 'Elige al menos una voz en la sección «Voz» para probarla.')
  }
  const roll = rollOf(`${a.session.fakeConversationId}:${a.session.messages.length}`)
  if (!shouldSpeak({ ...config, enabled: true }, { inboundAudio: false, roll, force: a.force })) {
    return idle(
      'text_only',
      config.trigger === 'on_audio'
        ? 'Esta respuesta saldría por texto: el cliente de prueba no mandó audio. Usa «Probar con voz» para oírla.'
        : 'Esta respuesta saldría por texto (no tocó voz por el porcentaje configurado).',
    )
  }
  const current = a.session.voiceId
    ? config.voices.find((v) => v.voice_id === a.session.voiceId)
    : undefined
  const voice: VoiceChoice =
    config.assignment === 'shared'
      ? (config.voices[0] as VoiceChoice)
      : (current ?? pickVoice(config.voices, a.pick))
  a.session.voiceId = voice.voice_id
  const spoken = await speakReply(
    { fetch: deps.integrations.fetch, sleep: deps.integrations.sleep },
    { key, config, voice, text: a.text },
  )
  if (!spoken.ok) {
    if (spoken.reason === 'nothing_to_say') {
      return idle(
        'text_only',
        'Todo el mensaje lleva datos (lista, enlace, precio, dirección o cita): sale por texto.',
      )
    }
    return {
      ...idle('error', ''),
      message:
        spoken.code === 'no_credits'
          ? 'Sin saldo en ElevenLabs: en producción se enviaría el texto y se avisaría al equipo.'
          : `No se pudo generar el audio (${spoken.code}): en producción se enviaría el texto.`,
    }
  }
  return {
    status: 'spoken',
    audio: `data:${spoken.audio.mime};base64,${Buffer.from(spoken.audio.data).toString('base64')}`,
    mime: spoken.audio.mime,
    voiceName: voice.name,
    transcript: spoken.split.spoken,
    textRest: spoken.split.rest || null,
    message: `Voz: ${voice.name}`,
  }
}
