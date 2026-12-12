import type { CopilotRefs } from './context'
import type { ProposalPayload } from './proposals'

/*
 * Las referencias cortas (P1, L1…) se numeran EN CADA TURNO (apartamentos por fecha de
 * cambio, clientes por último contacto). La propuesta pendiente guarda lo que la IA propuso con las
 * referencias de SU turno; al corregirla en el turno siguiente («no perdón, 390») la IA la recibía
 * con esas referencias viejas y, si otro cambio había reordenado la lista, «P3» ya era otro
 * apartamento (campaña B11: la corrección del 204 quedó sobre el 305). Aquí se traducen las
 * referencias de la propuesta a las del turno actual por su id; una que ya no está se quita (la IA
 * pregunta en vez de adivinar).
 */

const PARAM_PREFIX: Record<string, keyof CopilotRefs> = {
  property: 'P',
  lead: 'L',
  escalation: 'E',
  user: 'U',
  advisor: 'U',
  owner: 'O',
  appointment: 'A',
}

/** id detrás de una referencia (cada mapa guarda el id de una forma distinta). */
function idOf(v: unknown): string | null {
  if (typeof v === 'string') return v
  if (v && typeof v === 'object') {
    const o = v as { id?: unknown; leadId?: unknown }
    if (typeof o.leadId === 'string') return o.leadId
    if (typeof o.id === 'string') return o.id
  }
  return null
}

type AiOp = ProposalPayload['ai'][number]

/**
 * Solo las referencias que usa la propuesta, con su id (sin nombres: la propuesta queda en el
 * historial inmutable y no debe cargar datos personales de más).
 */
export function usedRefs(ai: AiOp[], refs: CopilotRefs): NonNullable<ProposalPayload['refs']> {
  const out: Record<string, [string, unknown][]> = {}
  for (const op of ai) {
    for (const [key, value] of Object.entries(op.params ?? {})) {
      const prefix = PARAM_PREFIX[key]
      if (!prefix || typeof value !== 'string') continue
      const id = idOf((refs[prefix] as Map<string, unknown>).get(value))
      if (id && !(out[prefix] ?? []).some(([k]) => k === value)) {
        out[prefix] = [...(out[prefix] ?? []), [value, id]]
      }
    }
  }
  return out
}

export function remapPendingRefs(
  ai: AiOp[],
  snapshot: ProposalPayload['refs'],
  current: CopilotRefs,
): AiOp[] {
  if (!snapshot) return ai
  const before = (prefix: string, ref: string) =>
    idOf((snapshot[prefix] ?? []).find(([k]) => k === ref)?.[1])
  const now = (prefix: keyof CopilotRefs, id: string) =>
    [...(current[prefix] as Map<string, unknown>).entries()].find(([, v]) => idOf(v) === id)?.[0]
  return ai.map((op) => {
    const params: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(op.params ?? {})) {
      const prefix = PARAM_PREFIX[key]
      if (!prefix || typeof value !== 'string' || !value.startsWith(prefix)) {
        params[key] = value
        continue
      }
      const id = before(prefix, value)
      const ref = id ? now(prefix, id) : undefined
      if (ref) params[key] = ref
      else if (!id) params[key] = value // sin foto de ese turno (p. ej. «NEW»): igual
    }
    return { ...op, params }
  })
}
