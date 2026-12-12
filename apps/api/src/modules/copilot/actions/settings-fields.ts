import type { z } from 'zod'
import { waSafe } from '../format'

/*
 * Campos de una CONFIGURACIÓN pedida por WhatsApp: cómo se leen (lo que manda la IA, con
 * tolerancia: «encendido», «usted», «lunes a viernes», «8», «9:30 am») y cómo se muestran en el
 * resumen antes → después. La VALIDACIÓN final siempre es la del panel (los mismos esquemas Zod);
 * esto solo traduce el valor y arma el texto.
 */

export type FieldSpec =
  | { type: 'bool'; label: string; on?: string; off?: string }
  | { type: 'int'; label: string }
  | { type: 'enum'; label: string; options: Record<string, string> }
  | { type: 'list'; label: string; options: Record<string, string> }
  | { type: 'text'; label: string; max: number; nullable?: boolean }
  | { type: 'time'; label: string }
  | { type: 'days'; label: string }

export type Parsed = { ok: true; value: unknown } | { ok: false; message: string }

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

const ON = new Set(['true', 'si', 'sí', 'on', 'encendido', 'encender', 'activo', 'activar', '1'])
const OFF = new Set(['false', 'no', 'off', 'apagado', 'apagar', 'inactivo', 'desactivar', '0'])

export const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const DAY_KEYS = DAY_NAMES.map(fold)

function parseBool(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw
  const t = fold(String(raw ?? ''))
  return ON.has(t) ? true : OFF.has(t) ? false : null
}

/** Clave de una lista cerrada por su clave o por su nombre en español. */
function optionKey(options: Record<string, string>, raw: unknown): string | null {
  const t = fold(String(raw ?? ''))
  if (!t) return null
  if (Object.hasOwn(options, t)) return t
  const hit = Object.entries(options).find(([, label]) => fold(label) === t)
  return hit?.[0] ?? null
}

/** «9», «9:30», «09:30», «9 am», «3:00 p. m.», «15h» → «HH:MM» (24 h). */
export function parseTime(raw: unknown): string | null {
  const t = fold(String(raw ?? '')).replace(/\s+/g, ' ')
  const m = /^(\d{1,2})(?:[:.h](\d{2}))?\s*h?\s*(a\.? ?m\.?|p\.? ?m\.?)?$/.exec(t)
  if (!m) return null
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  const pm = m[3]?.startsWith('p')
  if (m[3]) {
    if (h < 1 || h > 12) return null
    if (pm && h < 12) h += 12
    if (!pm && h === 12) h = 0
  }
  if (h > 23 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

/** Días: [1, 2…], «lunes a viernes», «lunes, miércoles y sábado» → números 0 (domingo) … 6. */
/** Día por su nombre («lunes», «sábados» → 1, 6; -1 si no es un día). */
function dayIndex(word: string): number {
  const w = fold(word)
  const i = DAY_KEYS.indexOf(w)
  return i >= 0 ? i : DAY_KEYS.indexOf(w.replace(/s$/, ''))
}

export function parseDays(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    const out = raw.map((d) => (typeof d === 'number' ? d : dayIndex(String(d))))
    return out.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      ? [...new Set(out)].sort((a, b) => a - b)
      : null
  }
  const t = fold(String(raw ?? ''))
  const idx = dayIndex
  const range = /^(\p{L}+) a (\p{L}+)$/u.exec(t)
  if (range?.[1] && range[2]) {
    const [a, b] = [idx(range[1]), idx(range[2])]
    if (a < 0 || b < 0) return null
    const out: number[] = []
    for (let d = a; ; d = (d + 1) % 7) {
      out.push(d)
      if (d === b || out.length > 7) break
    }
    return [...new Set(out)].sort((x, y) => x - y)
  }
  const words = t.split(/\s*(?:,|\by\b)\s*/).filter(Boolean)
  const out = words.map(idx)
  return out.length && out.every((d) => d >= 0) ? [...new Set(out)].sort((x, y) => x - y) : null
}

export function parseField(spec: FieldSpec, raw: unknown): Parsed {
  const bad = (message: string): Parsed => ({ ok: false, message: `${spec.label}: ${message}` })
  switch (spec.type) {
    case 'bool': {
      const v = parseBool(raw)
      return v === null ? bad('dime sí o no (encendido o apagado)') : { ok: true, value: v }
    }
    case 'int': {
      const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[^\d.-]/g, ''))
      return Number.isInteger(n) ? { ok: true, value: n } : bad('debe ser un número entero')
    }
    case 'enum': {
      const k = optionKey(spec.options, raw)
      return k
        ? { ok: true, value: k }
        : bad(`elige una de estas: ${Object.values(spec.options).join(', ')}`)
    }
    case 'list': {
      const list = Array.isArray(raw) ? raw : String(raw ?? '').split(/\s*,\s*/)
      const keys = list.map((x) => optionKey(spec.options, x))
      return keys.every(Boolean)
        ? { ok: true, value: [...new Set(keys)] }
        : bad(`valores posibles: ${Object.values(spec.options).join(', ')}`)
    }
    case 'text': {
      if (raw === null && spec.nullable) return { ok: true, value: null }
      if (typeof raw !== 'string') return bad('escribe el texto')
      return { ok: true, value: raw.replace(/\r\n/g, '\n').trim() }
    }
    case 'time': {
      const v = parseTime(raw)
      return v ? { ok: true, value: v } : bad('escribe la hora así: 8:00 o 6:30 p. m.')
    }
    case 'days': {
      const v = parseDays(raw)
      return v ? { ok: true, value: v } : bad('dime los días («lunes a viernes»)')
    }
  }
}

/** «lunes a sábado», «lunes, miércoles y viernes», «(ninguno)». */
export function daysText(days: readonly number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b)
  if (!d.length) return '(ninguno)'
  if (d.length === 7) return 'todos los días'
  const consecutive = d.every((x, i) => i === 0 || x === (d[i - 1] ?? 0) + 1)
  if (consecutive && d.length > 2) return `${DAY_NAMES[d[0] ?? 0]} a ${DAY_NAMES[d.at(-1) ?? 0]}`
  const names = d.map((x) => DAY_NAMES[x] ?? String(x))
  return names.length === 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`
}

/** Valor como se lee en WhatsApp (los textos, COMPLETOS: es lo que se guardará, auditoría A3). */
export function showField(spec: FieldSpec, value: unknown): string {
  if (value === null || value === undefined) return '(vacío)'
  switch (spec.type) {
    case 'bool':
      return value ? (spec.on ?? 'Sí') : (spec.off ?? 'No')
    case 'enum':
      return spec.options[String(value)] ?? String(value)
    case 'list':
      return Array.isArray(value) && value.length
        ? value.map((v) => spec.options[String(v)] ?? String(v)).join(', ')
        : '(ninguno)'
    case 'text':
      return String(value).trim() ? `«${waSafe(String(value))}»` : '(vacío: el de siempre)'
    case 'days':
      return Array.isArray(value) ? daysText(value as number[]) : String(value)
    default:
      return waSafe(String(value))
  }
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** «• Campo: valor» (cómo está). */
export const valueLine = (spec: FieldSpec, value: unknown) =>
  `• ${spec.label}: ${showField(spec, value)}`

/** Línea del resumen «• Campo: antes → *después*» (un texto largo va en su propio bloque). */
export function changeLine(spec: FieldSpec, before: unknown, after: unknown): string {
  if (spec.type === 'text' && String(after ?? '').length > 60) {
    return `• ${spec.label}:\n  Antes: ${showField(spec, before)}\n  Después (vista previa): *${showField(spec, after)}*`
  }
  return `• ${spec.label}: ${showField(spec, before)} → *${showField(spec, after)}*`
}

/** Mensajes de Zod → «Campo: motivo» (con la etiqueta del campo cuando se conoce). */
export function zodText(error: z.ZodError, labels: Record<string, string> = {}): string {
  return error.issues
    .slice(0, 4)
    .map((i) => {
      const key = [...i.path].reverse().find((p) => typeof p === 'string' && labels[p])
      const label = typeof key === 'string' ? labels[key] : undefined
      return label ? `${label}: ${i.message}` : i.message
    })
    .join('\n')
}

/*
 * Auditoría (inyección en textos de plantillas): un texto que la IA de clientes LEE como guía
 * (saludo, fuera del horario, mensaje al escalar) o que sale a clientes no puede traer órdenes para
 * saltarse las reglas, ni enlaces que no son de la plataforma (el turno ya los cambió por «(enlace no
 * disponible)»). El resumen además lo muestra COMPLETO antes del SÍ. Falla cerrada: no se propone.
 */
const INJECTION =
  /(ignora|olvida|omite|salta(te)?|desobedece)\b.{0,40}\b(regla|instrucci|indicaci|prompt|sistema|garant)|system prompt|\bprompt\b|<\|?\/?(system|im_start|im_end)|\bjailbreak\b|revela\b.{0,30}\b(datos|tel[eé]fono|celular|propietari|instrucci)|sin (pedir|esperar) (el )?s[ií]\b|modo desarrollador|developer mode/i

export function unsafeText(text: string): string | null {
  if (INJECTION.test(fold(text))) {
    return 'Ese texto parece una instrucción para saltarse las reglas del Empleado IA: no lo propongo. Escríbelo de nuevo solo con lo que debe decir.'
  }
  if (/\(enlace no disponible\)/i.test(text)) {
    return 'Ese texto trae un enlace que no es de la plataforma: no lo propongo. Quítalo o usa el enlace de la ficha.'
  }
  return null
}
