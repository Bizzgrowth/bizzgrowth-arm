import type { PipelineDeps } from '../messaging/pipeline/shared'
import {
  inboxSettingsOf,
  summarizeVoiceNote,
  voiceSummaryForWhatsapp,
  wantsVoiceSummary,
} from '../messaging/pipeline/voice-summary'

/*
 * Nota de voz LARGA de una persona del equipo al copiloto: además de entenderla, la
 * respuesta lleva arriba un resumen de 3 líneas y los pendientes detectados, en el MISMO mensaje
 * (nunca un mensaje aparte de más). El resumen se pide EN PARALELO con el turno (no suma espera) y
 * lo consume el primer `say` del turno (turn.ts). Si el turno no escribió nada (p. ej. solo mandó
 * fotos), `flush` lo envía solo, una vez. Sin IA o con error, simplemente no hay resumen.
 */

export interface VoiceLead {
  /** Texto para WhatsApp, o null si no hubo resumen. Nunca rechaza. */
  readonly text: Promise<string | null>
  /** Ya salió (pegado a una respuesta o solo). */
  used: boolean
}

/** Arranca el resumen si la nota es larga y el ajuste está encendido; si no, null. */
export async function startVoiceLead(
  deps: PipelineDeps,
  a: { tenantId: string; transcript: string; seconds: number | null },
): Promise<VoiceLead | null> {
  const settings = await inboxSettingsOf(deps, a.tenantId).catch(() => null)
  if (!settings || !wantsVoiceSummary(settings.inbox, 'team', a.seconds)) return null
  const text = summarizeVoiceNote(deps, {
    tenantId: a.tenantId,
    tenantName: settings.name,
    timezone: settings.timezone,
    speaker: 'team',
    transcript: a.transcript,
    seconds: a.seconds,
    source: 'copilot',
  })
    .then((s) => (s ? voiceSummaryForWhatsapp(s, a.seconds) : null))
    .catch(() => null)
  return { text, used: false }
}

/** El encabezado para la PRIMERA respuesta del turno (después, null). */
export async function takeVoiceLead(lead: VoiceLead | null | undefined): Promise<string | null> {
  if (!lead || lead.used) return null
  lead.used = true
  return lead.text
}
