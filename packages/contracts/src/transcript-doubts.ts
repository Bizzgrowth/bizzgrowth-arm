/*
 * Tramos dudosos de una transcripción de nota de voz. La transcripción propia (servicio
 * `stt`, por la confianza de Whisper) y los proveedores de IA (por instrucción) marcan así lo que
 * no se oyó bien:
 *
 *   [no se entiende]   un tramo que no se entendió
 *   [¿palabra?]        una o dos palabras dudosas (lo que creyó oír)
 *
 * La API lo usa para avisarle al Empleado IA que pregunte SOLO por esa parte si es un dato
 * importante; la Bandeja lo resalta para el equipo. Una sola definición para los dos lados.
 */

export const TRANSCRIPT_UNCLEAR = '[no se entiende]'

const DOUBT_SOURCE = String.raw`\[no se entiende\]|\[¿[^[\]]{1,80}\?\]`

export interface TranscriptPiece {
  text: string
  /** Tramo dudoso: `[no se entiende]` o `[¿…?]`. */
  doubt: boolean
}

/** ¿La transcripción tiene algún tramo que no se entendió bien? */
export function hasTranscriptDoubts(text: string): boolean {
  return new RegExp(DOUBT_SOURCE).test(text)
}

/** Parte el texto en tramos normales y dudosos (en orden; unidos dan el texto original). */
export function splitTranscriptDoubts(text: string): TranscriptPiece[] {
  const out: TranscriptPiece[] = []
  let last = 0
  for (const m of text.matchAll(new RegExp(DOUBT_SOURCE, 'g'))) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: text.slice(last, at), doubt: false })
    out.push({ text: m[0], doubt: true })
    last = at + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last), doubt: false })
  return out
}
