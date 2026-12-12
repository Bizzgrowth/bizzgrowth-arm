import {
  parseElevenLabsHistory,
  parseElevenLabsPostCall,
  verifyElevenLabsSignature,
} from './elevenlabs'
import { VoiceAgentError, type VoiceAgentErrorCode, type VoiceAgentProvider } from './types'

/*
 * Agente de voz FALSO (pruebas y simulador): habla el mismo «idioma» que ElevenLabs (firma,
 * post-llamada e historial) para que las pruebas recorran el camino real del servidor, pero
 * «Probar» no sale a Internet: responde según `agents` (clave → agente → nombre) o el error que la
 * prueba indique. Registra cada consulta en `checks`.
 */
export function createFakeVoiceAgent(
  opts: { agents?: Record<string, Record<string, string>>; fail?: VoiceAgentErrorCode } = {},
) {
  const checks: { apiKey: string; agentId: string }[] = []
  const provider: VoiceAgentProvider = {
    kind: 'fake',
    async checkAgent(apiKey, agentId) {
      checks.push({ apiKey, agentId })
      if (opts.fail) throw new VoiceAgentError(opts.fail)
      const agents = opts.agents?.[apiKey]
      if (!agents) throw new VoiceAgentError('invalid_key')
      const name = agents[agentId]
      if (name === undefined) throw new VoiceAgentError('agent_not_found')
      return { name }
    },
    verifyPostCall: verifyElevenLabsSignature,
    parsePostCall: parseElevenLabsPostCall,
    parseHistory: parseElevenLabsHistory,
  }
  return { provider, checks }
}
