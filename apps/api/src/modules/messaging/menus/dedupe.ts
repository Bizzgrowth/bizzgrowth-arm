import type { MenuOption } from '@inmobiliaria/contracts'

/*
 * (campaña P1 y P9) — El menú COMPLEMENTA la respuesta, nunca la reemplaza: la IA
 * siempre escribe la respuesta completa (el dato pedido o el listado numerado con sus datos) y aquí
 * se quita SOLO lo que el menú repetiría:
 *  - la introducción del menú («¿Cuál te interesa?») cuando el texto ya cierra con su pregunta
 *    (antes salían dos preguntas de cierre seguidas);
 *  - el menú numerado por QR cuando el texto ya enumera esas mismas opciones en el mismo orden
 *    (antes el listado salía dos veces: el de la IA, con precios, y el del menú).
 * Además, una pregunta del texto que solo pide elegir («¿cuál te llama la atención? dime el
 * número») no es una pregunta «propia»: un número suelto sí elige la opción (`resolve.ts`).
 */

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim()

const QUESTION = /[^.!?¿\n]*\?/g

/** ¿El último párrafo del texto trae una pregunta? (entonces el menú no suma la suya). */
export function endsWithQuestion(body: string): boolean {
  const paragraphs = body
    .trim()
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !/^https?:\/\/\S+$/.test(p))
  return /\?/.test(paragraphs.at(-1) ?? '')
}

/** Cuerpo + introducción del menú, sin dos preguntas de cierre seguidas. */
export function bodyWithIntro(body: string, intro: string): string {
  const b = body.trim()
  if (!b) return intro
  return endsWithQuestion(b) ? b : `${b}\n\n${intro}`
}

const ITEM = /^\s*(?:\d{1,2}\s*[.)-]|\d️?⃣|🔟)\s*(.+)$/u

/** ¿El texto ya enumera las opciones del menú («1. … 2. …» con su título y en su orden)? */
export function bodyListsOptions(body: string, options: readonly MenuOption[]): boolean {
  if (options.length < 2) return false
  const items = body
    .split('\n')
    .map((l) => ITEM.exec(l)?.[1])
    .filter((x): x is string => Boolean(x))
    .map(norm)
  if (items.length < options.length) return false
  return options.every((o, i) => sameItem(items[i] ?? '', norm(o.title)))
}

/** La línea nombra ese inmueble: su título, o sus números y otra palabra suya («Apto 305 Molino»). */
function sameItem(line: string, title: string): boolean {
  if (!title) return false
  if (line.includes(title.slice(0, 30))) return true
  const numbers = title.match(/\d+/g) ?? []
  const words = title.split(/\W+/u).filter((w) => w.length >= 4 && !/\d/.test(w))
  const has = (w: string) => new RegExp(`(^|\\W)${w}(\\W|$)`, 'u').test(line)
  return numbers.length > 0 && numbers.every(has) && words.some(has)
}

/** Preguntas que solo piden elegir una opción del menú (no esperan otro dato). */
const PICK =
  /cu[aá]l\s+(de\s+\S+\s+)?(te|le|les)\s+(interesa|llama|llam[oó]|gusta|sirve|queda)|dime\s+el\s+n[uú]mero|cu[aá]l\s+prefieres|qu[eé]\s+(horario|opci[oó]n|d[ií]a)\s+(te|le)\s+(sirve|queda|interesa|funciona)|qu[eé]\s+te\s+gustar[ií]a\s+hacer|te\s+ayudo\s+con\s+algo\s+m[aá]s/i

/** ¿La respuesta deja una pregunta PROPIA pendiente (no la de elegir del menú)? */
export function hasOwnQuestion(text: string): boolean {
  const questions = norm(text).match(QUESTION) ?? []
  return questions.some((q) => !PICK.test(q))
}
