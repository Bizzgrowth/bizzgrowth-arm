import type { CopilotSettingsArea } from '@inmobiliaria/contracts'
import { errors } from '../../../lib/errors'
import type { CopilotErrorCode } from '../errors'
import {
  changeLine,
  type FieldSpec,
  parseField,
  same,
  unsafeText,
  valueLine,
} from './settings-fields'
import type { ActionCtx } from './types'

/*
 * Pieza común de cada ÁREA de configuración por WhatsApp (settings-areas.ts): leer cómo está
 * (consulta `show_settings`), preparar el cambio (antes → después con la validación del panel) y
 * aplicarlo con el MISMO servicio del panel. La propuesta guarda el «antes» de lo que cambia: si
 * alguien lo cambia en el panel antes del SÍ, no se toca nada (`conflict`, como las fotos, M3).
 */

export type AreaResult =
  | { ok: true; payload: Record<string, unknown>; lines: string[] }
  | { ok: false; reply: string; code: CopilotErrorCode; noChange?: boolean }

export interface SettingsArea {
  key: CopilotSettingsArea
  /** Claves de `changes` que la IA puede mandar (va en la descripción de la acción). */
  hint: string
  show(ctx: ActionCtx): Promise<string[]>
  prepare(ctx: ActionCtx, changes: Record<string, unknown>): Promise<AreaResult>
  apply(ctx: ActionCtx, payload: Record<string, unknown>): Promise<string>
}

export const fail = (reply: string, code: CopilotErrorCode = 'validation'): AreaResult => ({
  ok: false,
  reply,
  code,
})

export const panelUrl = (ctx: ActionCtx, path: string) =>
  `${ctx.deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}${path}`

/** Lo que cambió en el panel entre el resumen y el SÍ. */
export const CHANGED_MEANWHILE =
  'Esa configuración cambió desde que te mostré el resumen (alguien la editó): no toqué nada. Pídemelo de nuevo para ver cómo quedó.'

/** Falla cerrada si lo guardado ya no es lo que la persona vio en el resumen. */
export function assertUnchanged(
  current: Record<string, unknown>,
  before: Record<string, unknown> | undefined,
) {
  for (const [k, v] of Object.entries(before ?? {})) {
    if (!same(current[k], v)) throw errors.conflict(CHANGED_MEANWHILE)
  }
}

export interface FlatPrepared {
  /** Solo lo que de verdad cambia (claves del área). */
  patch: Record<string, unknown>
  /** Valor actual de lo que cambia (para `assertUnchanged`). */
  before: Record<string, unknown>
  lines: string[]
}

/**
 * Cambios de un área «plana» (campo → valor): claves desconocidas, valores que no se leen, textos
 * con órdenes para la IA y «ya está así». La validación del panel la hace después cada área.
 */
export function flatChanges(
  fields: Record<string, FieldSpec>,
  current: Record<string, unknown>,
  changes: Record<string, unknown>,
): { ok: true; value: FlatPrepared } | { ok: false; result: AreaResult } {
  const unknown = Object.keys(changes).filter((k) => !Object.hasOwn(fields, k))
  if (unknown.length || !Object.keys(changes).length) {
    const list = Object.entries(fields)
      .map(([k, f]) => `• ${f.label} (${k})`)
      .join('\n')
    return { ok: false, result: fail(`Aquí puedo cambiar:\n${list}\n¿Cuál de esos?`) }
  }
  const patch: Record<string, unknown> = {}
  const before: Record<string, unknown> = {}
  const lines: string[] = []
  const problems: string[] = []
  for (const [k, raw] of Object.entries(changes)) {
    const spec = fields[k] as FieldSpec
    const parsed = parseField(spec, raw)
    if (!parsed.ok) {
      problems.push(parsed.message)
      continue
    }
    if (spec.type === 'text' && typeof parsed.value === 'string') {
      const why = unsafeText(parsed.value)
      if (why) return { ok: false, result: fail(why) }
      if (parsed.value.length > spec.max) {
        problems.push(`${spec.label}: máximo ${spec.max} caracteres (tiene ${parsed.value.length})`)
        continue
      }
    }
    if (same(parsed.value, current[k])) continue
    patch[k] = parsed.value
    before[k] = current[k]
    lines.push(changeLine(spec, current[k], parsed.value))
  }
  if (problems.length)
    return { ok: false, result: fail(`No puedo guardar eso:\n${problems.join('\n')}`) }
  if (!lines.length) {
    const now = Object.keys(changes)
      .map((k) => valueLine(fields[k] as FieldSpec, current[k]))
      .join('\n')
    return {
      ok: false,
      result: { ok: false, reply: `Ya está así:\n${now}`, code: 'validation', noChange: true },
    }
  }
  return { ok: true, value: { patch, before, lines } }
}

/** Líneas «• Campo: valor» de cómo está un área (consulta). */
export function currentLines(
  fields: Record<string, FieldSpec>,
  current: Record<string, unknown>,
): string[] {
  return Object.entries(fields).map(([k, spec]) => valueLine(spec, current[k]))
}
