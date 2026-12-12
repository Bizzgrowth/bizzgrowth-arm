import { ABUSE_SIGNALS as L } from './limits'
import { fingerprint, looksAutomated, normalize } from './text'

/*
 * Bucle con un bot ajeno. Antes bastaba la VELOCIDAD (12 idas y
 * vueltas en 15 min con mediana ≤ 8 s) y calló a clientes reales que contestan rápido («perfecto,
 * quiero visitarlo» → nada). Ahora la velocidad solo ABRE la sospecha; para pausar hace falta
 * además una SEÑAL DE MÁQUINA en lo que escribe el otro lado, como hacen los antispam de
 * conversación (deduplicar repetidos, firmas de autorespondedor, límites de ritmo muy por encima
 * del humano: Telegram «bot-to-bot», guardas de bucle de WhatsApp/Messenger):
 *  - autorespondedor: ≥ 50 % de sus mensajes con firma o menú numerado;
 *  - repetición: ≥ 50 % de sus mensajes tienen un gemelo idéntico o casi (misma huella o ≥ 80 %
 *    de palabras en común); las respuestas de ≤ 3 letras («ok», «sí») no cuentan;
 *  - escritura imposible: ≥ 50 % de respuestas de ≥ 25 caracteres a ≥ 12 caracteres/s (una
 *    persona en el celular escribe 3–7/s, y además lee lo nuestro);
 *  - metrónomo: intervalos y largos casi constantes (coeficiente de variación ≤ 5 % en los
 *    intervalos y ≤ 10 % en el largo, textos de ≥ 20 caracteres): una persona varía al leer y al
 *    escribir (A29 del banco, que espera siempre 3,5 s de calma, varía ~5 % pero escribe corto);
 *  - ritmo extremo: ≥ 20 idas y vueltas con mediana ≤ 2 s.
 * Preguntas cortas y distintas de una persona («tiene balcón?», «y el 204?», «cuánto vale?») a los
 * 4 s nunca cumplen ninguna. Tiempos reales medidos en ráfagas de 5–14 s entre mensajes,
 * a veces 1–2 s (esas las junta la ventana de espera en un solo turno).
 */

export interface LoopPair {
  /** Segundos entre nuestra respuesta y su mensaje. */
  gap: number
  /** Su mensaje. */
  text: string
}

export interface LoopVerdict {
  /** Señal de máquina que se cumplió (para la nota y el monitor). */
  signal: 'auto_reply' | 'repetition' | 'typing_speed' | 'metronome' | 'extreme_speed'
  label: string
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2
}

/** Coeficiente de variación (desviación / media); 0 con media 0. */
function variation(xs: number[]): number {
  if (xs.length < 2) return 1
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length
  if (mean <= 0) return 0
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length)
  return sd / mean
}

const words = (t: string) =>
  new Set(
    normalize(t)
      .replace(/[^\p{L}\d\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2),
  )

function similar(a: string, b: string): boolean {
  const fa = fingerprint(a)
  if (fa.length > 3 && fa === fingerprint(b)) return true
  const wa = words(a)
  const wb = words(b)
  if (wa.size < 3 || wb.size < 3) return false
  let common = 0
  for (const w of wa) if (wb.has(w)) common++
  return common / (wa.size + wb.size - common) >= L.bot.loop.similarity
}

/** Parte de los mensajes que tiene un gemelo (idéntico o casi) entre los demás. */
export function repetitionShare(texts: string[]): number {
  if (!texts.length) return 0
  const twins = texts.filter((t, i) => texts.some((u, j) => j !== i && similar(t, u))).length
  return twins / texts.length
}

/** Velocidad de escritura (caracteres/s) de cada respuesta de ≥ 25 caracteres. */
const fastTyping = (p: LoopPair) =>
  p.text.trim().length >= L.bot.loop.typingMinChars &&
  p.text.trim().length / Math.max(p.gap, 0.1) >= L.bot.loop.charsPerSecond

/**
 * Señal de máquina en un bucle ya sospechoso por velocidad, o null (persona que contesta
 * rápido: se le sigue respondiendo).
 */
export function machineSignal(pairs: LoopPair[]): LoopVerdict | null {
  const C = L.bot.loop
  const n = pairs.length
  if (n === 0) return null
  const texts = pairs.map((p) => p.text)
  const half = (k: number) => k / n >= C.share
  if (half(texts.filter(looksAutomated).length)) {
    return { signal: 'auto_reply', label: 'con forma de respuesta automática' }
  }
  if (repetitionShare(texts) >= C.share) {
    return { signal: 'repetition', label: 'repitiendo textos iguales o casi iguales' }
  }
  if (half(pairs.filter(fastTyping).length)) {
    return { signal: 'typing_speed', label: 'escribiendo más rápido de lo que escribe una persona' }
  }
  const lengths = texts.map((t) => t.trim().length)
  const meanLength = lengths.reduce((a, b) => a + b, 0) / n
  if (
    meanLength >= C.metronomeMinChars &&
    variation(pairs.map((p) => p.gap)) <= C.metronomeGapVariation &&
    variation(lengths) <= C.metronomeLengthVariation
  ) {
    return { signal: 'metronome', label: 'con ritmo y largo de mensaje casi constantes' }
  }
  if (n >= C.extremeExchanges && median(pairs.map((p) => p.gap)) <= C.extremeMedianSeconds) {
    return { signal: 'extreme_speed', label: `respondiendo en ≤ ${C.extremeMedianSeconds} s` }
  }
  return null
}
