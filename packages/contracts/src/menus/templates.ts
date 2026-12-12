import { z } from 'zod'
import { visibleLength } from './limits'

/*
 * Plantillas de texto editables con MARCADORES (`{{resumen}}`, `{{nombre}}`…), listas para
 * las plantillas del copiloto (COPILOTO-REGLAS.md D3/D4: resumen, confirmación, guardado,
 * errores, ayuda y bienvenida, cada una con variante individual y grupo). La tabla
 * `message_formats` ya reserva `copilot_templates`.
 *
 * Regla D4 (endurecida en la auditoría 2): lo que protege al usuario no se puede quitar NI
 * ESCONDER. Una plantilla no se guarda si:
 *  - le falta un marcador obligatorio o usa uno desconocido;
 *  - un marcador obligatorio va dentro de formato que lo oculta en WhatsApp (tachado `~…~`,
 *    monoespaciado `` `…` `` o bloque ``` ```…``` ```);
 *  - tiene más de `MAX_CONSECUTIVE_BREAKS` saltos de línea seguidos (WhatsApp lo colapsa en «Leer
 *    más» y lo de abajo no se ve) o el primer marcador obligatorio queda después de
 *    `markerWithin` caracteres;
 *  - dice algo que contradice la confirmación («no hace falta responder», «ya está hecho»…). Esa
 *    lista aplica a toda plantilla con marcadores obligatorios; la de «guardado» (que sí puede
 *    decir «ya quedó guardado») la apaga con `forbidden: []`.
 */

export const TEMPLATE_VARIANTS = ['individual', 'group'] as const
export type TemplateVariant = (typeof TEMPLATE_VARIANTS)[number]

const MARKER_RE = /\{\{\s*([a-z_]+)\s*\}\}/g

/** Saltos de línea seguidos permitidos (2 = una línea en blanco entre párrafos). */
export const MAX_CONSECUTIVE_BREAKS = 3
/** Caracteres visibles como máximo antes del primer marcador obligatorio. */
export const DEFAULT_MARKER_WITHIN = 400

/** Frases que contradicen una confirmación (se comparan sin tildes ni mayúsculas). */
export const CONFIRMATION_FORBIDDEN_PHRASES: readonly string[] = [
  'no hace falta responder',
  'no hace falta confirmar',
  'no hace falta que respondas',
  'no hace falta que confirmes',
  'no necesitas responder',
  'no necesitas confirmar',
  'no tienes que responder',
  'no tienes que confirmar',
  'no es necesario responder',
  'no es necesario confirmar',
  'no respondas',
  'ignora este mensaje',
  'ya esta hecho',
  'ya quedo guardado',
  'ya se guardo',
  'ya quedo listo',
  'se confirma solo',
  'se guarda solo',
]

/** Marcadores que usa una plantilla (sin repetir, en orden). */
export function templateMarkers(text: string): string[] {
  return [...new Set([...text.matchAll(MARKER_RE)].map((m) => m[1] ?? ''))].filter(Boolean)
}

export interface TemplateSpec {
  /** Marcadores que DEBE conservar (D4: lo que protege al usuario, p. ej. el resumen completo). */
  required: readonly string[]
  /** Marcadores permitidos (incluye los obligatorios). */
  allowed: readonly string[]
  max: number
  /** Caracteres visibles como máximo antes del primer marcador obligatorio. */
  markerWithin?: number
  /** Frases prohibidas (por defecto, con obligatorios: `CONFIRMATION_FORBIDDEN_PHRASES`). */
  forbidden?: readonly string[]
}

const normalize = (t: string) =>
  t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Tramos que WhatsApp muestra ocultos o como código: tachado, monoespaciado y bloques. */
function hiddenRanges(text: string): [number, number][] {
  const out: [number, number][] = []
  for (const re of [/```[\s\S]*?```/g, /`[^`\n]*`/g, /~[^~\n]*~/g]) {
    for (const m of text.matchAll(re)) out.push([m.index, m.index + m[0].length])
  }
  return out
}

/** Problemas de D4 (lista vacía = la plantilla protege lo que debe). */
export function templateIssues(text: string, spec: TemplateSpec): string[] {
  const issues: string[] = []
  if (visibleLength(text) > spec.max) issues.push(`Máximo ${spec.max} caracteres`)
  const used = templateMarkers(text)
  const missing = spec.required.filter((m) => !used.includes(m))
  if (missing.length) {
    issues.push(
      `Falta ${missing.map((m) => `{{${m}}}`).join(', ')}: es obligatorio y no se puede quitar`,
    )
  }
  const unknown = used.filter((m) => !spec.allowed.includes(m))
  if (unknown.length) {
    issues.push(`Marcador desconocido: ${unknown.map((m) => `{{${m}}}`).join(', ')}`)
  }
  if (new RegExp(`(?:\\n[ \\t]*){${MAX_CONSECUTIVE_BREAKS + 1},}`).test(text)) {
    issues.push(
      `Demasiados saltos de línea seguidos (máximo ${MAX_CONSECUTIVE_BREAKS}): WhatsApp esconde lo que queda abajo`,
    )
  }
  if (spec.required.length) {
    const hidden = hiddenRanges(text)
    const occurrences = [...text.matchAll(MARKER_RE)].filter((m) =>
      spec.required.includes(m[1] ?? ''),
    )
    const concealed = occurrences.filter((m) =>
      hidden.some(([a, b]) => m.index >= a && m.index < b),
    )
    if (concealed.length) {
      const names = [...new Set(concealed.map((m) => `{{${m[1]}}}`))].join(', ')
      issues.push(
        `${names} no puede ir tachado (~…~) ni como código (\`…\`): el cliente debe verlo completo`,
      )
    }
    const first = occurrences[0]
    const within = spec.markerWithin ?? DEFAULT_MARKER_WITHIN
    if (first && visibleLength(text.slice(0, first.index)) > within) {
      issues.push(
        `{{${first[1]}}} debe aparecer en los primeros ${within} caracteres (si no, queda escondido)`,
      )
    }
  }
  const forbidden = spec.forbidden ?? (spec.required.length ? CONFIRMATION_FORBIDDEN_PHRASES : [])
  const plain = ` ${normalize(text)} `
  const said = forbidden.filter((p) => plain.includes(` ${normalize(p)} `))
  if (said.length) {
    issues.push(`No puede decir «${said[0]}»: contradice la confirmación que protege la plantilla`)
  }
  return issues
}

/** Esquema de una plantilla con la regla D4 completa (ver arriba); un error por problema. */
export function messageTemplateSchema(spec: TemplateSpec) {
  return z
    .string()
    .trim()
    .min(1, 'La plantilla no puede quedar vacía')
    .superRefine((text, ctx) => {
      for (const message of templateIssues(text, spec)) ctx.addIssue({ code: 'custom', message })
    })
}

/** Reemplaza los marcadores (los que falten en `values` quedan vacíos). */
export function fillTemplate(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(MARKER_RE, (_, name: string) => values[name] ?? '')
}
