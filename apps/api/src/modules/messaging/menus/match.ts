import type { MenuChoiceVia, MenuOption } from '@inmobiliaria/contracts'

/*
 * Respuesta del cliente → opción de un menú (puro, sin base). Por la API oficial llega el
 * id del botón o de la fila (`button_reply` / `list_reply`); por QR el cliente escribe:
 *  - el número: «2», «2.», «2)», «la 2», «el 2», «opción 2», «#2», «la dos»;
 *  - el emoji numérico: «2️⃣», «🔟»;
 *  - el texto de la opción, normalizado (sin tildes, mayúsculas ni signos): «ver mas fotos»,
 *    «Ver más fotos por favor». Una frase LARGA que solo menciona la opción NO cuenta (sin falsos
 *    positivos: «quiero ver más fotos de la cocina y saber el precio» sigue como texto normal).
 * El número solo vale si `numbers` (el menú es lo último que dijo el asistente o el cliente lo
 * citó): un «2» tras otra pregunta («¿cuántas habitaciones?») es una respuesta, no una opción.
 */

export interface MenuMatch {
  index: number
  via: MenuChoiceVia
}

const WORDS: Record<string, number> = {
  uno: 1,
  una: 1,
  primera: 1,
  primero: 1,
  dos: 2,
  segunda: 2,
  segundo: 2,
  tres: 3,
  tercera: 3,
  tercero: 3,
  cuatro: 4,
  cuarta: 4,
  cuarto: 4,
  cinco: 5,
  quinta: 5,
  quinto: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
}

/** Minúsculas, sin tildes, sin emojis ni signos, espacios simples. */
export function normalizeReply(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** «2️⃣» / «🔟» (solo, con espacios o punto). */
function emojiNumber(text: string): number | null {
  const t = text.trim()
  if (/^🔟\s*\.?$/u.test(t)) return 10
  const m = /^([0-9])️?⃣\s*\.?$/u.exec(t)
  return m ? Number(m[1]) : null
}

const PREFIX = '(?:la|el|opcion|numero|num|#|n)?'

/** Número escrito («2», «la 2», «opción dos»…); null si el texto es otra cosa. */
function writtenNumber(text: string): number | null {
  const raw = text.trim()
  if (/^#\s*\d{1,2}$/.test(raw)) return Number(raw.replace(/\D/g, ''))
  const n = normalizeReply(raw)
  const digit = new RegExp(`^${PREFIX}\\s*(\\d{1,2})$`).exec(n)
  if (digit) return Number(digit[1])
  const word = new RegExp(`^${PREFIX}\\s*([a-z]+)$`).exec(n)
  if (word?.[1] && WORDS[word[1]] !== undefined) return WORDS[word[1]] ?? null
  return null
}

/** Palabras de relleno que se toleran alrededor del texto de una opción. */
const FILLER = new Set([
  'quiero',
  'me',
  'gustaria',
  'por',
  'favor',
  'porfa',
  'porfavor',
  'si',
  'ok',
  'dale',
  'la',
  'el',
  'opcion',
  'de',
  'esa',
  'ese',
  'mejor',
  'gracias',
  'quisiera',
  'deseo',
  'prefiero',
  'y',
])

/** El texto es la opción (o la opción con 1–3 palabras de relleno), nunca una frase larga. */
function textMatches(text: string, title: string): boolean {
  const t = normalizeReply(text)
  const o = normalizeReply(title)
  if (!t || !o) return false
  if (t === o) return true
  if (!` ${t} `.includes(` ${o} `)) return false
  const rest = ` ${t} `.replace(` ${o} `, ' ').trim()
  const extra = rest ? rest.split(' ') : []
  return extra.length <= 3 && extra.every((w) => FILLER.has(w))
}

export function matchMenuReply(
  text: string,
  options: readonly MenuOption[],
  opts: { numbers: boolean },
): MenuMatch | null {
  if (!text.trim() || options.length === 0) return null
  if (opts.numbers) {
    const e = emojiNumber(text)
    if (e !== null) return e >= 1 && e <= options.length ? { index: e - 1, via: 'emoji' } : null
    const n = writtenNumber(text)
    if (n !== null) return n >= 1 && n <= options.length ? { index: n - 1, via: 'number' } : null
  }
  const hits = options
    .map((o, index) => ({ index, ok: textMatches(text, o.title) }))
    .filter((h) => h.ok)
  // Dos opciones que coinciden (títulos que se contienen) = ambiguo: sigue como texto.
  return hits.length === 1 && hits[0] ? { index: hits[0].index, via: 'text' } : null
}
