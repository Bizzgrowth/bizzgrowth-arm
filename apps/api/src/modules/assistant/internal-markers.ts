import type { AgentRunResult } from '../../integrations/ai/client'

/*
 * — Textos INTERNOS que nunca le llegan al cliente.
 *  - Marcas del historial que lee la IA (`messaging/ai-trace.ts`, `menus/resolve.ts`): la opción
 *    elegida de un menú, lo editado o borrado. El modelo a veces las copia en su respuesta
 *    («¿Qué te gustaría hacer? [opciones que se le ofrecieron: 1. Agendar visita · …]»).
 *  - El motivo de `sin_respuesta` escrito como texto («Sin respuesta: Ya presenté las opciones y
 *    el usuario decidirá…»): es un turno SIN respuesta, no un mensaje.
 * `normalizeAgentResult` corre apenas vuelve la IA (`agent-request.ts`, pipeline y chat de
 * prueba) y `stripInternalMarkers` otra vez en el filtro de salida (`reply-filter.ts`).
 */

const MARKERS: RegExp[] = [
  // Menú ofrecido (formato anterior) y opción elegida.
  /\[\s*opciones que se le (?:ofrecieron|ofreci[oó])[^\]\n]*\]?/giu,
  /\[\s*opci[oó]n del men[uú][^\]\n]*\]/giu,
  /\[\s*eligi[oó] la opci[oó]n[^\]\n]*\]/giu,
  /\(\s*eligi[oó]\s*:[^)\n]*\)/giu,
  // Menú en el historial: nota aparte del texto.
  /\[\s*men[uú] enviado con este mensaje[^\]\n]*\]/giu,
  // Ediciones y borrados.
  /\[\s*editado; antes dec[ií]a:[^\]\n]*\]/giu,
  /\[\s*el (?:cliente|equipo) borr[oó] este mensaje[^\]\n]*\]/giu,
]

/** Quita las marcas internas y deja el texto prolijo (sin espacios ni líneas sobrantes). */
export function stripInternalMarkers(text: string): string {
  let out = text
  for (const re of MARKERS) out = out.replace(re, '')
  if (out === text) return text
  return out
    .split('\n')
    .map((l) =>
      l
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+([?!.,])/g, '$1')
        .trimEnd(),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const NO_REPLY_RE =
  /^\s*\[?\s*(?:sin[ _]respuesta|no[ _]respondo|no[ _]responder|no_reply)\s*\]?\s*(?:[:：—–-]\s*([\s\S]*?))?\s*\.?\s*$/iu

/**
 * «Sin respuesta: …» (o «No respondo: …», «[sin respuesta]»): la IA escribió el motivo en vez de
 * llamar la herramienta. Devuelve el motivo (texto interno) o null si es una respuesta normal.
 */
export function writtenNoReplyMotive(text: string): string | null {
  // Todo el mensaje es el rótulo (con o sin motivo tras «:» o «-»): «No respondo por WhatsApp
  // temas legales» o «Sin respuesta aún del propietario, …» siguen siendo respuestas normales.
  const m = NO_REPLY_RE.exec(text)
  if (!m) return null
  return (m[1] ?? '').trim() || 'sin motivo'
}

/**
 * Resultado de la IA sin textos internos: marcas quitadas y «Sin respuesta: …» convertido en un
 * turno sin respuesta cuando no trae nada más que enviar.
 */
export function normalizeAgentResult(result: AgentRunResult): AgentRunResult {
  if (result.skipped_reason || !result.reply_text) return result
  const noReply = (motive: string): AgentRunResult =>
    result.media.length === 0
      ? {
          ...result,
          reply_text: '',
          quick_replies: null,
          skipped_reason: 'no_reply',
          no_reply_reason: result.no_reply_reason ?? motive,
        }
      : { ...result, reply_text: '' }
  const motive = writtenNoReplyMotive(result.reply_text)
  if (motive !== null) return noReply(motive)
  const clean = stripInternalMarkers(result.reply_text)
  if (clean === result.reply_text) return result
  // Solo había una marca interna: no hay nada que decirle al cliente.
  if (!clean) return noReply('la respuesta solo traía una marca interna')
  return { ...result, reply_text: clean }
}
