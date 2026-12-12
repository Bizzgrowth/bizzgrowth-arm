import {
  IMPORT_FIELDS,
  type ImportEntity,
  type ImportMapping,
  type ImportRowError,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'
import { clip, convertCell } from './values'

/*
 * Fila del archivo → valores por campo. Aplica el mapeo de columnas, convierte cada celda
 * (values.ts) y traduce los errores de Zod a mensajes en español con la etiqueta del campo.
 * Las reglas de negocio son las de los contratos de crear (ver rows-entities.ts).
 */

export interface RowValues {
  /** Valores convertidos SOLO de las celdas con contenido (clave de `IMPORT_FIELDS`). */
  values: Record<string, unknown>
  errors: ImportRowError[]
}

/** Valores de la fila según el mapeo; celdas vacías = campo omitido (aplica el defecto). */
export function collectRow(
  entity: ImportEntity,
  mapping: ImportMapping,
  row: number,
  cells: readonly string[],
): RowValues {
  const values: Record<string, unknown> = {}
  const errors: ImportRowError[] = []
  for (const field of IMPORT_FIELDS[entity]) {
    const col = mapping[field.key]
    if (col === null || col === undefined) continue
    const raw = (cells[col] ?? '').trim()
    if (raw === '') continue
    const c = convertCell(field, raw)
    if (c.ok) values[field.key] = c.value
    else errors.push({ row, field: field.key, message: c.message })
  }
  return { values, errors }
}

/** Campos obligatorios sin columna asignada (etiquetas). */
export function missingRequired(entity: ImportEntity, mapping: ImportMapping): string[] {
  return IMPORT_FIELDS[entity]
    .filter((f) => f.required && (mapping[f.key] === null || mapping[f.key] === undefined))
    .map((f) => f.label)
}

/** Etiqueta de un campo de importación (o la clave si no existe). */
export function fieldLabel(entity: ImportEntity, key: string): string {
  return IMPORT_FIELDS[entity].find((f) => f.key === key)?.label ?? key
}

type Issue = z.core.$ZodIssue

/** Mensajes en español para los errores genéricos de Zod (los propios ya vienen en español). */
export function spanishIssue(iss: z.core.$ZodRawIssue): string {
  switch (iss.code) {
    case 'invalid_type':
      return iss.input === undefined || iss.input === null ? 'Es obligatorio' : 'Valor inválido'
    case 'too_small':
      return iss.origin === 'string'
        ? `Mínimo ${String(iss.minimum)} caracteres`
        : iss.origin === 'array'
          ? `Mínimo ${String(iss.minimum)} elementos`
          : `Debe ser al menos ${String(iss.minimum)}`
    case 'too_big':
      return iss.origin === 'string'
        ? `Máximo ${String(iss.maximum)} caracteres`
        : iss.origin === 'array'
          ? `Máximo ${String(iss.maximum)} elementos`
          : `Debe ser como mucho ${String(iss.maximum)}`
    case 'invalid_format':
      return iss.format === 'email' ? 'Correo electrónico inválido' : 'Formato inválido'
    case 'invalid_value':
      return 'Valor no permitido'
    default:
      return 'Valor inválido'
  }
}

/**
 * Errores de Zod → errores de la fila. `fieldOf` traduce la ruta del contrato a la clave del
 * campo de importación (p. ej. `preferences.budget_max` → `prefBudgetMax`).
 */
export function zodRowErrors(
  entity: ImportEntity,
  row: number,
  issues: readonly Issue[],
  fieldOf: (path: readonly PropertyKey[]) => string | null,
): ImportRowError[] {
  const seen = new Set<string>()
  const out: ImportRowError[] = []
  for (const iss of issues) {
    const field = fieldOf(iss.path)
    const key = `${field ?? ''}:${iss.message}`
    if (seen.has(key)) continue
    seen.add(key)
    const label = field ? fieldLabel(entity, field) : null
    out.push({ row, field, message: label ? `${label}: ${iss.message}` : iss.message })
  }
  return out
}

/** Valor de texto de un campo ya convertido (o `undefined`). */
export const textOf = (values: Record<string, unknown>, key: string): string | undefined =>
  typeof values[key] === 'string' ? (values[key] as string) : undefined

export { clip }
