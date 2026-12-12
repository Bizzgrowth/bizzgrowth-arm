import {
  APPOINTMENT_STATUS_LABELS,
  ESCALATION_STATUS_LABELS,
  LEAD_STATUS_LABELS,
  PROPERTY_STATUS_LABELS,
} from '@inmobiliaria/contracts'
import type { CopilotContext } from './context'

/*
 * RED DE SEGURIDAD sobre el texto de la IA antes de enviarlo a la persona (la IA ya lo
 * evita por prompt y `apps/ai/agent/copilot_refs.py` lo corrige; esto es lo último):
 *   - las referencias internas (P1, L1, A1, E1, U1, O1) solo viajan entre la API y la IA: en el
 *     texto salen el título del apartamento, el nombre del cliente, la cita…;
 *   - los estados en inglés (`pending_approval`, `qualified`, `active`…) salen en español.
 * Nunca se tocan las URL (un slug podría contener «new» o «open»).
 */

const REF = /\b([PLAEUO])(\d{1,3})\b/g
const GROUP = /\s*\(\s*([PLAEUO]\d{1,3}(?:\s*(?:,|\/|\by\b|\be\b)\s*[PLAEUO]\d{1,3})*)\s*\)/g
/** Una referencia suelta, con el paréntesis que la acompañe («P2 (Torre Arrayanes)»). */
const BARE = /\b([PLAEUO]\d{1,3})\b(\s*\(([^()]{1,60})\))?/g
const URL = /https?:\/\/\S+/gi

/** Estado (clave) → etiqueta en español (las claves de los cuatro módulos no se repiten). */
const STATUS_WORDS: Record<string, string> = {
  ...PROPERTY_STATUS_LABELS,
  ...ESCALATION_STATUS_LABELS,
  ...APPOINTMENT_STATUS_LABELS,
  ...LEAD_STATUS_LABELS,
}
const STATUS = new RegExp(
  `\\b(${Object.keys(STATUS_WORDS)
    .sort((a, b) => b.length - a.length)
    .join('|')})\\b`,
  'g',
)

const s = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '')

/** Referencia → cómo se le dice a la persona, con las filas del contexto del turno. */
export function refNames(c: Pick<CopilotContext, keyof Omit<CopilotContext, 'refs'>>) {
  const names = new Map<string, string>()
  const put = (ref: unknown, label: string) => {
    if (s(ref)) names.set(s(ref), label)
  }
  for (const r of c.properties) put(r.ref, s(r.title) || s(r.code) || 'el apartamento')
  for (const r of c.leads) put(r.ref, s(r.name) || 'el cliente')
  for (const r of c.team) put(r.ref, s(r.name) || 'alguien del equipo')
  for (const r of c.owners) put(r.ref, s(r.name) || 'el propietario')
  for (const r of c.escalations)
    put(r.ref, s(r.ticket) ? `la escalación ${s(r.ticket)}` : 'la escalación')
  for (const r of c.appointments) {
    const who = names.get(s(r.lead))
    const label = who ? `la cita de ${who}` : 'la cita'
    put(r.ref, s(r.when) ? `${label} (${s(r.when)})` : label)
  }
  return names
}

/** ¿Lo que va justo antes ya lo nombra? (el nombre completo, su número o sus dos primeras palabras) */
function namedBefore(before: string, label: string): boolean {
  const b = before.trimEnd().toLowerCase()
  const lab = label.toLowerCase()
  if (b.endsWith(lab)) return true
  const tail = b.slice(-30)
  if ((lab.match(/\d{2,}/g) ?? []).some((n) => new RegExp(`\\b${n}\\b`).test(tail))) return true
  const words = lab.split(/\s+/)
  return words.length >= 2 && b.slice(-40).includes(words.slice(0, 2).join(' '))
}

function plain(text: string, names: ReadonlyMap<string, string>, statuses: boolean): string {
  const grouped = text.replace(GROUP, (all: string, inner: string, offset: number) => {
    const labels = [...inner.matchAll(REF)].map((m) => names.get(m[0]))
    if (!labels.length || labels.some((l) => !l)) return all
    // «Camila», «el Penthouse 501 (P4)» → sin el paréntesis: ya está nombrado justo antes.
    if (labels.length === 1 && namedBefore(text.slice(0, offset), String(labels[0]))) return ''
    return ` (${labels.join(', ')})`
  })
  const out = grouped.replace(
    BARE,
    (
      all: string,
      ref: string,
      tail: string | undefined,
      inner: string | undefined,
      offset: number,
    ) => {
      let label = names.get(ref)
      if (!label) return all
      const words = label.split(/\s+/)
      // «el apartamento P2» → «el apartamento 204 Torre Arrayanes» (no «apartamento Apartamento»).
      const first = words[0]?.toLowerCase() ?? ''
      if (words.length > 1 && grouped.slice(0, offset).toLowerCase().endsWith(`${first} `)) {
        label = words.slice(1).join(' ')
      }
      // «P2 (Torre Arrayanes)» → sin repetir entre paréntesis lo que ya dice el nombre.
      const keepTail = inner && !label.toLowerCase().includes(inner.trim().toLowerCase())
      return label + (keepTail ? (tail ?? '') : '')
    },
  )
  return statuses ? out.replace(STATUS, (m) => STATUS_WORDS[m] ?? m) : out
}

/**
 * Texto de la IA → texto para la persona: sin referencias internas ni estados en inglés.
 * `statuses: false` para un mensaje que irá a un CLIENTE (ahí «open house» es texto, no un estado).
 */
export function humanize(
  text: string,
  names: ReadonlyMap<string, string>,
  o: { statuses?: boolean } = {},
): string {
  const statuses = o.statuses ?? true
  const out: string[] = []
  let last = 0
  for (const m of text.matchAll(URL)) {
    out.push(plain(text.slice(last, m.index), names, statuses), m[0])
    last = (m.index ?? 0) + m[0].length
  }
  out.push(plain(text.slice(last), names, statuses))
  return out.join('')
}
