/*
 * Señales de texto del antiabuso (funciones puras, sin base de datos). Conservadoras:
 * cada una por sí sola NO pausa; los detectores (`detectors.ts`) exigen que se repitan.
 */

const DIACRITICS = /[̀-ͯ]/g

/** Texto comparable: sin tildes, minúsculas, espacios colapsados. */
export function normalize(text: string): string {
  return text.normalize('NFKD').replace(DIACRITICS, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Huella para "casi idénticos": además quita números y signos ("Mensaje 1" ≈ "mensaje 2!!").
 * Vacía si el texto no tiene letras (solo emojis o símbolos se comparan por `normalize`).
 */
export function fingerprint(text: string): string {
  const n = normalize(text)
  const letters = n
    .replace(/[0-9]+/g, '#')
    .replace(/[^\p{L}#\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  return /\p{L}/u.test(letters) ? letters : n
}

const LETTER = /\p{L}/u
const EMOJI_OR_SYMBOL = /^(?:[\p{S}\p{P}\p{Extended_Pictographic}\p{M}\s]|\u{200D}|\u{FE0F})+$/u
const URL_OR_MAIL = /^(https?:\/\/|www\.)|@|\.(com|co|net|org)\b/i
const VOWELS = /[aeiouy]/

/** Cadena aleatoria: ≥ 5 consonantes seguidas o una palabra larga sin vocales ("asdfghjkl"). */
function randomToken(token: string): boolean {
  const t = normalize(token).replace(/[^a-zñ]/g, '')
  if (t.length < 5) return false
  if (!VOWELS.test(t) && t.length >= 6) return true
  return /[bcdfghjklmnñpqrstvwxz]{5,}/.test(t)
}

/**
 * Mensaje sin sentido: solo símbolos/emojis (≥ 4), muy pocas letras, cadenas aleatorias o un
 * bloque largo sin espacios mezclando letras y números. Un "👍" o un "?" sueltos NO cuentan.
 */
export function isGibberish(text: string): boolean {
  const raw = text.trim()
  if (!raw) return false
  const compact = raw.replace(/\s+/g, '')
  const chars = [...compact]
  if (EMOJI_OR_SYMBOL.test(raw)) return chars.length >= 4
  const letters = chars.filter((c) => LETTER.test(c)).length
  if (chars.length >= 8 && letters / chars.length < 0.5) return true
  const tokens = raw.split(/\s+/).filter((t) => !URL_OR_MAIL.test(t))
  if (tokens.some((t) => t.length >= 25 && /\d/.test(t) && LETTER.test(t))) return true
  const words = tokens.filter((t) => t.replace(/[^\p{L}]/gu, '').length >= 5)
  if (words.length === 0) return false
  const random = words.filter(randomToken).length
  return random > 0 && random * 2 >= words.length
}

/** Frases de autorespondedores (WhatsApp Business, centrales, bots) en español e inglés. */
const AUTO_REPLY = [
  /mensaje autom[aá]tico/i,
  /respuesta autom[aá]tica/i,
  /este es un mensaje generado/i,
  /no responda(s)? (a )?este mensaje/i,
  /gracias por (comunicarte|comunicarse|escribirnos|contactarnos)/i,
  /en (breve|un momento|unos minutos) (te|le) (atenderemos|responderemos|contactaremos)/i,
  /nuestro horario de atenci[oó]n es/i,
  /(escribe|responde|digita|marca|env[ií]a) (el|la)? ?(n[uú]mero|opci[oó]n)/i,
  /selecciona (una|la) opci[oó]n/i,
  /men[uú] principal/i,
  /\b(auto-?reply|automatic reply|automated message|this is an automated)\b/i,
  /\b(reply with|press|type) (the )?(number|option)\b/i,
  /\bi am (an? )?(bot|virtual assistant|ai assistant)\b/i,
  /\bsoy (un|una) (bot|asistente virtual|asistente autom[aá]tic[oa])\b/i,
]

const MENU_LINE = /^\s*(\d{1,2}\s*[.)\-:]|[0-9]️?⃣|[a-e]\))\s*\S/u

/** Menú numerado: 3 o más líneas con forma de opción ("1. Ventas", "2️⃣ Soporte"). */
export function isNumberedMenu(text: string): boolean {
  return text.split(/\n/).filter((line) => MENU_LINE.test(line)).length >= 3
}

/** Firma de otro bot: frase de autorespondedor o menú numerado. */
export function looksAutomated(text: string): boolean {
  return isNumberedMenu(text) || AUTO_REPLY.some((re) => re.test(text))
}
