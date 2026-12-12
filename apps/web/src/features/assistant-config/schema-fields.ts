import {
  ASSISTANT_FIELD_LABELS,
  ASSISTANT_NODE_SCHEMAS,
  type AssistantNodeId,
} from '@inmobiliaria/contracts'
import { z } from 'zod'

/*
 * Formularios GENERADOS de los esquemas de contracts (ASISTENTE-CONFIGURABLE.md §6): el tipo de
 * control, los límites (mínimo, máximo, caracteres, elementos) y el valor por defecto salen del
 * esquema Zod de cada nodo vía JSON Schema. Si un límite cambia en contracts, el panel lo sigue
 * sin tocar la web. Los textos de ayuda viven en `copy.ts`.
 */

export type FieldSpec =
  | { kind: 'boolean' }
  | { kind: 'enum'; options: string[] }
  | { kind: 'int'; min: number; max: number }
  | { kind: 'text'; min: number; max: number; nullable: boolean }
  | { kind: 'enum-list'; options: string[]; max: number }
  | { kind: 'text-list'; max: number; itemMin: number; itemMax: number }
  | { kind: 'object-list'; max: number; item: Record<string, FieldSpec> }

export interface NodeField {
  name: string
  label: string
  spec: FieldSpec
  defaultValue: unknown
}

interface Json {
  type?: string | string[]
  enum?: unknown[]
  const?: unknown
  anyOf?: Json[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  maxItems?: number
  items?: Json
  properties?: Record<string, Json>
  default?: unknown
}

/** `anyOf: [X, {type: null}]` (nullable) → X. */
function unwrap(s: Json): { schema: Json; nullable: boolean } {
  const variants = s.anyOf ?? []
  const value = variants.find((v) => v.type !== 'null')
  if (variants.length > 0 && value) return { schema: value, nullable: true }
  return { schema: s, nullable: false }
}

function specOf(raw: Json): FieldSpec {
  const { schema: s, nullable } = unwrap(raw)
  if (s.type === 'boolean' || typeof s.const === 'boolean') return { kind: 'boolean' }
  if (s.enum) return { kind: 'enum', options: s.enum.map(String) }
  if (s.type === 'integer' || s.type === 'number') {
    return { kind: 'int', min: s.minimum ?? 0, max: s.maximum ?? Number.MAX_SAFE_INTEGER }
  }
  if (s.type === 'string') {
    return { kind: 'text', min: s.minLength ?? 0, max: s.maxLength ?? 1000, nullable }
  }
  if (s.type === 'array' && s.items) {
    const item = unwrap(s.items).schema
    const max = s.maxItems ?? 20
    if (item.enum) return { kind: 'enum-list', options: item.enum.map(String), max }
    if (item.type === 'string') {
      return {
        kind: 'text-list',
        max,
        itemMin: item.minLength ?? 0,
        itemMax: item.maxLength ?? 200,
      }
    }
    if (item.properties) {
      return {
        kind: 'object-list',
        max,
        item: Object.fromEntries(Object.entries(item.properties).map(([k, v]) => [k, specOf(v)])),
      }
    }
  }
  return { kind: 'text', min: 0, max: 1000, nullable }
}

const cache = new Map<AssistantNodeId, NodeField[]>()

/** Campos editables de un nodo (sin `enabled`, que va en la cabecera del panel), en orden. */
export function nodeFields(node: AssistantNodeId): NodeField[] {
  const hit = cache.get(node)
  if (hit) return hit
  const schema = ASSISTANT_NODE_SCHEMAS[node]
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json
  const defaults = schema.parse({}) as Record<string, unknown>
  const labels = ASSISTANT_FIELD_LABELS[node] as Record<string, string>
  const fields = Object.keys(labels)
    .filter((name) => name !== 'enabled')
    .map((name) => ({
      name,
      label: labels[name] ?? name,
      spec: specOf(json.properties?.[name] ?? {}),
      defaultValue: defaults[name],
    }))
  cache.set(node, fields)
  return fields
}

/** Valores por defecto del nodo (para «Restablecer»). */
export const nodeDefaults = (node: AssistantNodeId) =>
  ASSISTANT_NODE_SCHEMAS[node].parse({}) as Record<string, unknown>
