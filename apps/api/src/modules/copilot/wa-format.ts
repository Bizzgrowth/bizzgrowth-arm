/*
 * A «¿Qué capacidades tienes…?» el copiloto
 * respondió «Te resumo: consulto apartamentos (ficha, fotos y enlace), citas de hoy, mañana, esta
 * semana o el mes, clientes con su estado y asesor, …» TODO EN UNA LÍNEA. El prompt ya pide formato
 * de WhatsApp (apps/ai/agent/copilot.py); esta es la RED DETERMINISTA antes de enviar un texto que
 * escribió la IA para la PERSONA DEL EQUIPO (nunca el que va a un cliente, `send_message`):
 *   1. Markdown que WhatsApp no muestra: `**x**` → `*x*`, sin `#` de encabezado.
 *   2. Un texto largo (> 220 caracteres) sin ningún salto de línea que es una ENUMERACIÓN (tras «:»,
 *      4 o más elementos separados por comas o «;») → una línea por elemento («• …»).
 *   3. Si sigue siendo largo (> 280) y en una sola línea: párrafos de a dos oraciones.
 * Las URLs nunca se tocan (no se parte dentro de ellas ni se les cambia nada).
 */

const LONG = 220
const VERY_LONG = 280
const MIN_ITEMS = 4
const URL = /\bhttps?:\/\/\S+/gi

/** Aplica `fn` solo al texto que NO es URL. */
function outsideUrls(text: string, fn: (s: string) => string): string {
  let out = ''
  let last = 0
  for (const m of text.matchAll(URL)) {
    out += fn(text.slice(last, m.index)) + m[0]
    last = (m.index ?? 0) + m[0].length
  }
  return out + fn(text.slice(last))
}

function markdownToWhatsApp(text: string): string {
  return outsideUrls(text, (s) =>
    s
      .replace(/\*\*([^*\n]+?)\*\*/g, '*$1*')
      .replace(/__([^_\n]+?)__/g, '_$1_')
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, ''),
  )
}

/** Partes de una enumeración separadas por comas o «;» (nunca dentro de paréntesis ni de URLs). */
function splitItems(s: string): string[] {
  const items: string[] = []
  let depth = 0
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] ?? ''
    if (ch === '(') depth++
    if (ch === ')') depth = Math.max(0, depth - 1)
    const sep = depth === 0 && (ch === ';' || ch === ',') && s[i + 1] === ' '
    // «1,5» (sin espacio) no separa; una URL nunca lleva espacios, así que no se parte por dentro.
    if (sep) {
      items.push(cur.trim())
      cur = ''
      i++
      continue
    }
    cur += ch
  }
  if (cur.trim()) items.push(cur.trim())
  return items
}

/** «Te resumo: a, b, c y d. Para cambios…» → encabezado, lista y cierre. */
function asList(text: string): string | null {
  const colon = text.indexOf(': ')
  if (colon < 0 || colon > 160) return null
  const head = text.slice(0, colon + 1)
  const rest = text.slice(colon + 2)
  // La enumeración termina en el primer punto que cierra una oración (no el de una URL o cifra).
  const end = /[.!?](?=\s+[¿¡A-ZÁÉÍÓÚÑ]|\s*$)/.exec(rest)
  const body = end ? rest.slice(0, end.index) : rest
  const tail = end ? rest.slice(end.index + 1).trim() : ''
  const items = splitItems(body)
  if (items.length < MIN_ITEMS) return null
  // «… y quién las lleva» queda en el último elemento: partir en la «y» rompe elementos reales.
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  return [head, ...items.filter(Boolean).map((i) => `• ${cap(i)}`), ...(tail ? ['', tail] : [])]
    .join('\n')
    .trim()
}

/** Párrafos de a dos oraciones (sin partir URLs: una URL no deja «. Mayúscula» por dentro). */
function asParagraphs(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÑ0-9*])/)
  if (sentences.length < 3) return text
  const out: string[] = []
  for (let i = 0; i < sentences.length; i += 2) out.push(sentences.slice(i, i + 2).join(' '))
  return out.join('\n\n')
}

/** Texto de la IA para la persona del equipo, legible en WhatsApp. */
export function waFormat(text: string): string {
  let t = markdownToWhatsApp(text)
  if (t.length > LONG && !t.includes('\n')) t = asList(t) ?? t
  if (t.length > VERY_LONG && !t.includes('\n')) t = asParagraphs(t)
  return t
}
