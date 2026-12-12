import { randomInt } from 'node:crypto'
import type { AssistantVoiceConfig, VoiceChoice } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { leadVoices } from '../../db/schema'

/*
 * Qué voz usa cada cliente.
 *  - «Una voz para todos»: la primera del grupo.
 *  - «Una voz por chat»: la primera vez que se le habla con voz a ese cliente se asigna una del
 *    grupo AL AZAR y queda FIJA en `lead_voices` (también en conversaciones futuras). Si esa voz
 *    sale del grupo, se asigna una nueva y queda fija. `pick` se inyecta en las pruebas.
 */

export type PickFn = (n: number) => number
const defaultPick: PickFn = (n) => randomInt(n)

export function pickVoice(voices: VoiceChoice[], pick: PickFn = defaultPick): VoiceChoice {
  const v = voices[pick(voices.length)]
  if (!v) throw new Error('El grupo de voces está vacío')
  return v
}

export async function assignVoice(
  tx: Tx,
  a: { tenantId: string; leadId: string; config: AssistantVoiceConfig; pick?: PickFn },
): Promise<VoiceChoice> {
  const { config } = a
  const first = config.voices[0]
  if (!first) throw new Error('El grupo de voces está vacío')
  if (config.assignment === 'shared') return first
  const [row] = await tx.select().from(leadVoices).where(eq(leadVoices.leadId, a.leadId))
  const current = row && config.voices.find((v) => v.voice_id === row.voiceId)
  if (current) return current
  const chosen = pickVoice(config.voices, a.pick)
  await tx
    .insert(leadVoices)
    .values({
      leadId: a.leadId,
      tenantId: a.tenantId,
      voiceId: chosen.voice_id,
      voiceName: chosen.name,
    })
    .onConflictDoUpdate({
      target: leadVoices.leadId,
      set: { voiceId: chosen.voice_id, voiceName: chosen.name, assignedAt: new Date() },
    })
  return chosen
}
