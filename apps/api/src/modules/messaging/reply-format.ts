/*
 * Formato legible de lo que el Empleado IA envía por WhatsApp (determinista, idempotente).
 * El modelo suele entregar todo «muy pegado»: aquí se garantiza, sin cambiar ni una palabra,
 *  - UNA línea en blanco entre párrafos (nunca 3+ saltos seguidos);
 *  - las listas (viñetas, numeradas, líneas que abren con emoji) en líneas propias, separadas del
 *    texto que las rodea, y sus ítems juntos entre sí;
 *  - un párrafo largo (≥ 3 oraciones o > 240 caracteres) partido en párrafos cortos por oración;
 *  - la línea que termina en «:» se queda pegada a lo que presenta (enlace o lista);
 *  - el texto citado (`> …`) queda como bloque, y las URL, los decimales, las abreviaturas y las
 *    negritas de WhatsApp (`*…*`) nunca se parten.
 */

const BULLET = /^\s*(?:[-•–—·]\s+|\d{1,2}[.)]\s+|[*]\s+(?!\S*\*))/u
const EMOJI_START = /^\s*(?:\p{Extended_Pictographic}|\p{Regional_Indicator})/u
const QUOTE = /^\s*>/
const CONTINUATION = /^\s{2,}\S/
const ABBREVIATIONS = new Set([
  'sr',
  'sra',
  'srta',
  'dr',
  'dra',
  'av',
  'cra',
  'cr',
  'cl',
  'kr',
  'no',
  'nro',
  'núm',
  'apto',
  'ap',
  'etc',
  'vs',
  'pág',
  'ej',
  'aprox',
  'mín',
  'máx',
  'tel',
  'cel',
  'cc',
  'hab',
  'int',
  'mz',
  'lt',
  'esq',
  'ed',
  'urb',
  'ud',
  'uds',
  'a.m',
  'p.m',
])
const LONG_PARAGRAPH = 240
const CHUNK_TARGET = 200

type Kind = 'blank' | 'item' | 'quote' | 'text'

function kindOf(line: string): Kind {
  if (!line.trim()) return 'blank'
  if (QUOTE.test(line)) return 'quote'
  if (BULLET.test(line) || EMOJI_START.test(line)) return 'item'
  return 'text'
}

/** Posiciones donde termina una oración (y empieza la siguiente), fuera de negritas y URL. */
function sentenceCuts(text: string): number[] {
  const cuts: number[] = []
  const re = /([.!?…]+["”')\]]*)(\s+)(?=[A-ZÁÉÍÓÚÑ¿¡*_0-9\p{Extended_Pictographic}])/gu
  for (const m of text.matchAll(re)) {
    const mark = m[1] ?? ''
    const gap = m[2] ?? ''
    const end = (m.index ?? 0) + mark.length
    const before = text.slice(0, end)
    // Dentro de una negrita abierta: no se parte.
    if ((before.match(/\*/g)?.length ?? 0) % 2 === 1) continue
    const word = /([\p{L}.]+)[.!?…]+["”')\]]*$/u.exec(before)?.[1]?.toLowerCase().replace(/\.$/, '')
    if (mark === '.' && word && (ABBREVIATIONS.has(word) || word.length === 1)) continue
    // «1. Algo»: el número de una lista no cierra una oración.
    if (/(?:^|\s)\d{1,2}[.)]$/.test(before) && mark.length === 1) continue
    cuts.push(end + gap.length)
  }
  return cuts
}

/** Parte un párrafo largo en trozos de una o varias oraciones (≈ 200 caracteres). */
function splitParagraph(text: string): string[] {
  const flat = text.trim()
  if (flat.length === 0) return []
  const cuts = sentenceCuts(flat)
  if (cuts.length < 1) return [flat]
  const sentences: string[] = []
  let from = 0
  for (const c of cuts) {
    sentences.push(flat.slice(from, c).trim())
    from = c
  }
  sentences.push(flat.slice(from).trim())
  if (sentences.length < 3 && flat.length <= LONG_PARAGRAPH) return [flat]
  const chunks: string[] = []
  let cur = ''
  for (const s of sentences) {
    if (cur && cur.length + 1 + s.length > CHUNK_TARGET) {
      chunks.push(cur)
      cur = s
    } else {
      cur = cur ? `${cur} ${s}` : s
    }
  }
  if (cur) chunks.push(cur)
  return chunks
}

export function formatReplyText(input: string): string {
  const lines = input
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
  const out: string[] = []
  const last = { kind: 'blank' as Kind, line: '' }
  const push = (line: string, kind: Kind, tight: boolean) => {
    if (out.length > 0 && !tight && last.kind !== 'blank') out.push('')
    out.push(line)
    last.kind = kind
    last.line = line
  }
  for (const line of lines) {
    const kind = kindOf(line)
    if (kind === 'blank') {
      if (last.kind !== 'blank') out.push('')
      last.kind = 'blank'
      continue
    }
    const prev = last.kind
    const endsWithColon = /:\s*$/.test(last.line) && prev !== 'blank'
    if (kind === 'item') {
      // Ítems consecutivos juntos; antes del primero, línea en blanco (salvo tras «:»).
      push(line, 'item', prev === 'item' || endsWithColon)
    } else if (kind === 'quote') {
      push(line, 'quote', prev === 'quote' || endsWithColon)
    } else if (CONTINUATION.test(line) && (prev === 'item' || prev === 'quote')) {
      push(line, prev, true)
    } else {
      splitParagraph(line).forEach((part, i) => {
        push(part, 'text', i === 0 && endsWithColon)
      })
    }
  }
  while (out[out.length - 1] === '') out.pop()
  while (out[0] === '') out.shift()
  return out.join('\n')
}
