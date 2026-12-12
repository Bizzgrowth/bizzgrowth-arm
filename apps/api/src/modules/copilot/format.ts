import {
  AMENITY_LABELS,
  COPILOT_PROPERTY_FIELDS,
  type CopilotConfirmConfig,
  type CopilotPropertyField,
  confirmEmojiHint,
  OPERATION_TYPE_LABELS,
  PROPERTY_STATUS_LABELS,
  PROPERTY_TYPE_LABELS,
} from '@inmobiliaria/contracts'
import type { properties } from '../../db/schema'

/*
 * textos del copiloto en WhatsApp (ficha, antes → después, propuestas). Formato legible en
 * el celular: negritas de WhatsApp (*…*), cifras con puntos de miles y etiquetas en español.
 */

export type PropertyRow = typeof properties.$inferSelect

/**
 * texto que viene de DATOS (descripción, títulos, nombres) neutralizado para WhatsApp: un
 * `*`, `_`, `~` o «`» suelto abría un negrito/cursiva/tachado/código que se comía el resto del
 * mensaje (primera prueba real: «Parqueadero *RV-20 · Depósito…»). Se cambian por caracteres que
 * se ven igual pero WhatsApp no interpreta (∗ ∼ ˋ ˍ), así el resumen sigue mostrando lo que se
 * guarda (auditoría A3). El `_` dentro de una palabra (correo, usuario) no formatea y se deja.
 */
export function waSafe(text: string): string {
  return text
    .replace(/\*/g, '∗')
    .replace(/~/g, '∼')
    .replace(/`/g, 'ˋ')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, 'ˍ')
}

/** Negrita de WhatsApp sobre un texto de datos (neutralizado). */
export const bold = (text: unknown) => `*${waSafe(String(text))}*`

const money = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`
const LABELS: Record<string, Record<string, string>> = {
  propertyType: PROPERTY_TYPE_LABELS,
  operationType: OPERATION_TYPE_LABELS,
  status: PROPERTY_STATUS_LABELS,
}

/**
 * Valor de un campo como se lee en WhatsApp. `full` (auditoría A3): en un RESUMEN que espera el SÍ
 * se muestra COMPLETO lo que se va a guardar (nunca se guarda algo que no se mostró); recortado
 * solo en la ficha de consulta.
 */
export function formatValue(field: string, value: unknown, full = false): string {
  if (value === null || value === undefined || value === '') return '(vacío)'
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  if (field === 'amenities' && Array.isArray(value)) {
    return value.length
      ? value.map((a) => AMENITY_LABELS[String(a)] ?? String(a)).join(', ')
      : '(ninguna)'
  }
  if (LABELS[field]) return LABELS[field]?.[String(value)] ?? String(value)
  if (['price', 'rentPrice', 'adminFee'].includes(field)) return money(Number(value))
  if (field === 'totalArea' || field === 'builtArea') {
    return `${Number(value).toLocaleString('es-CO')} m²`
  }
  if (field === 'description' && !full) {
    const s = String(value)
    return waSafe(s.length > 160 ? `${s.slice(0, 160)}…` : s)
  }
  return waSafe(String(value))
}

/** Valor actual de un campo editable en la fila guardada (NUMERIC llega como texto). */
export function currentValue(p: PropertyRow, field: CopilotPropertyField): unknown {
  const v = (p as unknown as Record<string, unknown>)[field]
  if (['price', 'rentPrice', 'adminFee', 'totalArea', 'builtArea', 'bathrooms'].includes(field)) {
    return v === null || v === undefined ? null : Number(v)
  }
  return v ?? null
}

export const propertyName = (p: Pick<PropertyRow, 'title' | 'propertyCode'>) =>
  `${bold(p.title)}${p.propertyCode ? ` (${waSafe(p.propertyCode)})` : ''}`

/**
 * Ficha completa de un apartamento (consulta). `link` = la línea «Ver publicación: <url>» o
 * por qué no está publicada (links.ts).
 */
export function fichaText(
  p: PropertyRow,
  extra: { owner?: string | null; link?: string } = {},
): string {
  const lines = (Object.keys(COPILOT_PROPERTY_FIELDS) as CopilotPropertyField[])
    .filter((f) => f !== 'title')
    .map((f) => [f, currentValue(p, f)] as const)
    .filter(([f, v]) => v !== null && v !== '' && !(f === 'isForSale' || f === 'isForRent'))
    .filter(([, v]) => !(Array.isArray(v) && v.length === 0))
    .map(([f, v]) => `• ${COPILOT_PROPERTY_FIELDS[f]}: ${formatValue(f, v)}`)
  const photos = `• Fotos: ${p.images.length}${p.videos.length ? ` · videos: ${p.videos.length}` : ''}`
  const owner =
    extra.owner === undefined ? [] : [`• Propietario: ${waSafe(extra.owner ?? '(sin asignar)')}`]
  const link = extra.link ? [extra.link] : []
  return [`🏠 ${propertyName(p)}`, ...lines, photos, ...owner, ...link].join('\n')
}

/** Líneas «Campo: antes → después» de un cambio (solo lo que de verdad cambia). */
export function diffLines(p: PropertyRow, changes: Record<string, unknown>): string[] {
  return Object.entries(changes).map(([f, to]) => {
    const label = COPILOT_PROPERTY_FIELDS[f as CopilotPropertyField] ?? f
    const from = currentValue(p, f as CopilotPropertyField)
    return `• ${label}: ${formatValue(f, from)} → *${formatValue(f, to, true)}*`
  })
}

/** Ficha de una publicación NUEVA (antes de crearla). */
export function newFichaLines(fields: Record<string, unknown>): string[] {
  return Object.entries(fields)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .filter(([, v]) => !(Array.isArray(v) && v.length === 0))
    .map(
      ([f, v]) =>
        `• ${COPILOT_PROPERTY_FIELDS[f as CopilotPropertyField] ?? f}: ${formatValue(f, v, true)}`,
    )
}

/**
 * Cómo confirmar el resumen. en un chat DIRECTO basta un SÍ suelto (el dueño: «en un 1 a 1
 * no debería exigir responder al mensaje»); en un GRUPO el SÍ debe citar el resumen (A2).
 */
export const CONFIRM_HINT = (
  minutes: number,
  group: boolean,
  /** (B7): emojis de la inmobiliaria; sin ellos, solo SÍ / NO escrito. */
  confirm?: CopilotConfirmConfig,
) => {
  const emojis = confirm ? confirmEmojiHint(confirm, group) : ''
  return `Responde *SÍ*${group ? ' citando este mensaje' : ''} para hacerlo o *NO* para cancelar (vence en ${minutes} min).${emojis ? ` ${emojis}` : ''} Si quieres cambiar algo, dímelo aquí mismo.`
}
