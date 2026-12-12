import { type ImportField, normalizeHeader } from '@inmobiliaria/contracts'

/*
 * Conversión de una celda (texto) al valor que esperan los contratos de crear propiedad,
 * propietario y lead. Formatos colombianos: punto de miles y coma decimal en dinero
 * ("$ 1.250.000,50"); también se aceptan los formatos de Excel en inglés ("1,250,000.50") y
 * los números sin separadores. Lo que no se puede interpretar devuelve un error en español.
 */

export type Converted = { ok: true; value: unknown } | { ok: false; message: string }

const ok = (value: unknown): Converted => ({ ok: true, value })
const fail = (message: string): Converted => ({ ok: false, message })

/**
 * Número desde texto. `thousandsDot`: un punto seguido de grupos de 3 dígitos es de miles
 * ("450.000" = 450000), como en pesos y cantidades enteras; para coordenadas y áreas no.
 */
export function parseNumber(raw: string, thousandsDot: boolean): number | null {
  let s = raw
    .replace(/cop|\$|usd|mts?2?|m2|m²/gi, '')
    .replace(/[\s ']/g, '')
    .trim()
  if (s === '') return null
  const negative = s.startsWith('-')
  if (negative) s = s.slice(1)
  if (!/^[\d.,]+$/.test(s)) return null
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    // Los dos: el último es el decimal.
    const dec = lastDot > lastComma ? '.' : ','
    const thousands = dec === '.' ? ',' : '.'
    s = s.replaceAll(thousands, '').replace(dec, '.')
  } else if (lastComma >= 0) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) && thousandsDot ? s.replaceAll(',', '') : s.replace(',', '.')
  } else if (lastDot >= 0) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s) && thousandsDot) s = s.replaceAll('.', '')
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return negative ? -n : n
}

const TRUE = new Set(['si', 's', 'x', '1', 'true', 'verdadero', 'yes', 'y'])
const FALSE = new Set(['no', 'n', '0', 'false', 'falso'])

export function parseBoolean(raw: string): boolean | null {
  const n = normalizeHeader(raw)
  if (TRUE.has(n)) return true
  if (FALSE.has(n)) return false
  return null
}

/** Opción de un `enum` por su etiqueta, un nombre aceptado o su clave interna. */
export function parseOption(raw: string, field: ImportField): string | null {
  const n = normalizeHeader(raw)
  for (const [key, names] of Object.entries(field.options ?? {})) {
    if (normalizeHeader(key) === n) return key
    if (names.some((name) => normalizeHeader(name) === n)) return key
  }
  return null
}

/** Lista separada por coma, punto y coma, barra vertical o salto de línea. */
export function splitList(raw: string): string[] {
  return raw
    .split(/[,;|\n]+/)
    .map((v) => v.trim())
    .filter(Boolean)
}

const optionNames = (field: ImportField) =>
  Object.values(field.options ?? {})
    .map((names) => names[0])
    .join(', ')

/**
 * Celda → valor para el contrato. Una celda vacía nunca llega aquí (el campo se omite y
 * aplica el valor por defecto del contrato).
 */
export function convertCell(field: ImportField, raw: string): Converted {
  switch (field.kind) {
    case 'text':
    case 'phone':
      return ok(raw)
    case 'email':
      return ok(raw.toLowerCase())
    case 'money':
    case 'integer': {
      const n = parseNumber(raw, true)
      if (n === null) return fail(`${field.label}: "${clip(raw)}" no es un número válido`)
      return ok(n)
    }
    case 'decimal': {
      const n = parseNumber(raw, false)
      if (n === null) return fail(`${field.label}: "${clip(raw)}" no es un número válido`)
      return ok(n)
    }
    case 'boolean': {
      const b = parseBoolean(raw)
      if (b === null) return fail(`${field.label}: usa Sí o No`)
      return ok(b)
    }
    case 'enum': {
      const v = parseOption(raw, field)
      if (v === null)
        return fail(`${field.label}: "${clip(raw)}" no es válido (${optionNames(field)})`)
      return ok(v)
    }
    case 'list': {
      const items = splitList(raw)
      if (!field.options) return ok(items)
      const out: string[] = []
      for (const item of items) {
        const v = parseOption(item, field)
        if (v === null) {
          return fail(`${field.label}: "${clip(item)}" no es válido (${optionNames(field)})`)
        }
        out.push(v)
      }
      return ok([...new Set(out)])
    }
    case 'phones':
      return ok(splitList(raw))
  }
}

/** Recorta un valor para mostrarlo en un mensaje (nunca el texto completo de la celda). */
export function clip(value: string, max = 40): string {
  return value.length > max ? `${value.slice(0, max)}…` : value
}
