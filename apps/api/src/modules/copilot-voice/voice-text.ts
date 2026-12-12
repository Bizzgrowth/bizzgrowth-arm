/*
 * Del texto de WhatsApp del copiloto a algo que se pueda DECIR en una llamada: sin enlaces
 * (se mandan por WhatsApp), sin *negritas* ni símbolos de lista, sin emojis, en frases. Lo que el
 * agente de voz lee no debe sonar a «asterisco, viñeta, hache te te pe ese».
 */

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu

/** Máximo que se dice de una vez; lo demás va completo por WhatsApp. */
export const VOICE_MAX_CHARS = 700

function line(raw: string): string {
  let t = raw
    .replace(URL_RE, '')
    .replace(/[*_~`]/g, '')
    .replace(EMOJI_RE, '')
    .replace(/^\s*(?:[•\-–·]|\d+[).])\s*/u, (m) => (/\d/.test(m) ? `${m.trim()} ` : ''))
    .replace(/[∗∼ˋˍ]/g, '')
    .replace(/\s*:\s*$/, ':')
    .replace(/\s+/g, ' ')
    .trim()
  // Etiquetas que quedaron huérfanas al quitar el enlace («Ver publicación:», «Galería:»).
  if (/^(ver publicaci[oó]n|galer[ií]a|enlace|link)\s*:?$/i.test(t)) t = ''
  return t
}

export interface SpokenText {
  /** Lo que se dice. */
  text: string
  /** Se recortó o traía enlaces: conviene mandar el texto completo por WhatsApp. */
  truncated: boolean
  hadLinks: boolean
}

export function toSpeech(whatsapp: string): SpokenText {
  const hadLinks = URL_RE.test(whatsapp)
  URL_RE.lastIndex = 0
  const parts = whatsapp
    .split(/\n+/)
    .map(line)
    .filter(Boolean)
    .map((p) => (/[.!?:;,]$/.test(p) ? p : `${p}.`))
  let text = parts.join(' ').replace(/\s+/g, ' ').trim()
  let truncated = false
  if (text.length > VOICE_MAX_CHARS) {
    const cut = text.slice(0, VOICE_MAX_CHARS)
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf(': '))
    text = (end > 200 ? cut.slice(0, end + 1) : cut).trim()
    truncated = true
  }
  return { text, truncated, hadLinks }
}

/**
 * ¿Lo último que dijo la PERSONA (según la transcripción del agente) es un sí/no? El «sí» que
 * confirma un cambio se comprueba aquí contra lo que se OYÓ, no contra lo que el modelo del agente
 * dice que se oyó.
 */
export function lastPersonTurn(turns: { role: 'person' | 'agent'; text: string }[]) {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]
    if (t?.role === 'person') return t.text
  }
  return null
}

/** «sí», «sí, confírmalo», «sí señor», «confirmo» (no «sí… pero cámbialo a 400»). */
export function spokenYes(text: string | null): boolean {
  if (!text) return false
  const t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return /^(si|confirmo|claro que si|si claro|si senor|si senora|si por favor|si confirmo|si hazlo|si dale|si confirmalo|si correcto|si de una|si listo)( (confirmo|por favor|gracias|hazlo|dale|confirmalo|de una))*$/.test(
    t,
  )
}

export function spokenNo(text: string | null): boolean {
  if (!text) return false
  const t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return /^(no|no gracias|no no|cancela|cancelalo|no lo hagas|no mejor no|mejor no|no cancela|no cancelalo)$/.test(
    t,
  )
}

const PIN_WORDS = '(?:cero|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)'
const PIN_WORDS_RE = new RegExp(`\\b${PIN_WORDS}(?:[\\s,.-]+${PIN_WORDS}){3,}\\b`, 'gi')

/**
 * La transcripción se guarda con el PIN tachado: 4 a 6 dígitos sueltos («4821», «4 8 2 1») o dichos
 * en palabras. Un precio («394.000.000», «425 millones») no se toca.
 */
export const redactPin = (text: string) =>
  text.replace(/(?<![\d.,])\d(?:[ -]?\d){3,5}(?![\d.,])/g, '••••').replace(PIN_WORDS_RE, '••••')
