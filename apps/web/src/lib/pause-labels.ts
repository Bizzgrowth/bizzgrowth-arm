import type { AssistantPauseReason } from '@inmobiliaria/contracts'
import { codeOrText } from './labels'

/*
 * Motivos de pausa del asistente (`conversations.bot_paused_reason`); el resto es texto libre.
 * Separado de `labels.ts` (tope de líneas). Como allí, solo TIPOS de contracts (bundle inicial).
 */

/** Pausas del antiabuso (el detalle de cada una va en la nota interna de la conversación). */
const ASSISTANT_PAUSE_LABELS: Readonly<Record<AssistantPauseReason, string>> = {
  flood: 'Ráfaga de mensajes',
  repeated: 'Mensajes repetidos',
  gibberish: 'Mensajes sin sentido',
  bot_detected: 'Parece un bot ajeno (respuestas automáticas)',
  budget: 'Tope de respuestas de IA',
  agent_pause: 'El Empleado IA decidió no responder',
  manipulation: 'Insiste en manipular al Empleado IA',
  // Spam de contenido (Bandeja › «Spam», con «No es spam»).
  spam: 'Marcado como spam',
}

export const BOT_PAUSE_REASON_LABELS: Readonly<Record<string, string>> = {
  manual: 'Pausa manual',
  agent_reply: 'Un asesor respondió la conversación',
  // Alguien la tomó desde la bandeja (no se reanuda sola).
  taken: 'La atiende una persona',
  // Chat nuevo que abrió un asesor (el asistente empieza apagado en ese chat).
  human_started: 'Chat iniciado por un asesor',
  escalation: 'Escalación abierta',
  escalation_active: 'Escalación abierta',
  bot_paused_escalation_active: 'Escalación abierta',
  ...ASSISTANT_PAUSE_LABELS,
}

export function botPauseReasonLabel(reason: string | null | undefined): string {
  return codeOrText([BOT_PAUSE_REASON_LABELS], reason, '')
}
