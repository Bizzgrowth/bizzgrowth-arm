import { z } from 'zod'

/*
 * Campos de un esquema Zod para las tablas de la referencia (nombre, tipo, obligatorio, ayuda),
 * con el MISMO JSON Schema que publica `GET /v1/openapi.json`.
 */

type JsonSchema = {
  type?: string | string[]
  enum?: unknown[]
  const?: unknown
  format?: string
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  anyOf?: JsonSchema[]
  default?: unknown
  minimum?: number
  maximum?: number
  maxLength?: number
}

export interface Field {
  name: string
  type: string
  required: boolean
  hint: string | null
}

function typeOf(s: JsonSchema): string {
  if (s.const !== undefined) return JSON.stringify(s.const)
  if (s.enum) return s.enum.map(String).join(' | ')
  if (s.anyOf) return [...new Set(s.anyOf.map(typeOf))].filter((t) => t !== 'null').join(' | ')
  if (s.type === 'array') return `${s.items ? typeOf(s.items) : 'valor'}[]`
  const t = Array.isArray(s.type) ? s.type.filter((x) => x !== 'null').join(' | ') : s.type
  return s.format ? `${t ?? 'string'} (${s.format})` : (t ?? 'objeto')
}

const nullable = (s: JsonSchema) =>
  s.anyOf?.some((x) => x.type === 'null') || (Array.isArray(s.type) && s.type.includes('null'))

function hintOf(s: JsonSchema): string | null {
  const parts: string[] = []
  if (s.description) parts.push(s.description)
  if (s.default !== undefined && s.default !== null) {
    parts.push(`Por defecto ${JSON.stringify(s.default)}`)
  }
  const inner = s.anyOf?.find((x) => x.type !== 'null') ?? s
  if (inner.minimum !== undefined && inner.maximum !== undefined) {
    parts.push(`Entre ${inner.minimum} y ${inner.maximum}`)
  } else if (inner.maxLength !== undefined) {
    parts.push(`Máximo ${inner.maxLength} caracteres`)
  }
  if (nullable(s)) parts.push('Acepta null')
  return parts.length ? parts.join(' · ') : null
}

export function fieldsOf(schema: z.ZodType | null | undefined): Field[] {
  if (!schema) return []
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema
  const required = new Set(json.required ?? [])
  return Object.entries(json.properties ?? {}).map(([name, s]) => ({
    name,
    type: typeOf(s),
    required: required.has(name),
    hint: hintOf(s),
  }))
}
