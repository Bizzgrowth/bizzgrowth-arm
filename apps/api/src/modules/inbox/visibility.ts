import { eq, isNull, or, type SQL } from 'drizzle-orm'
import { leads } from '../../db/schema'
import type { Scope } from '../../lib/scope'

/*
 * Qué conversaciones ve cada rol en la bandeja (CANALES-Y-BANDEJA.md §6.5, pregunta §10.4).
 * Hoy, como en leads: admin, asesor y solo lectura ven TODAS las de su inmobiliaria (`all`).
 * Preparado para "solo las asignadas" (`assigned`): el asesor vería los leads asignados a él y
 * los sin asignar; lo ajeno respondería el 404 genérico. ACTIVARLO exige aplicar esta MISMA
 * condición en el módulo de leads (lista, detalle, conversaciones) para no romper la paridad
 * UI/API: por eso es una constante y no un ajuste por inmobiliaria mientras el usuario no lo pida.
 */
export type AgentScope = 'all' | 'assigned'
export const INBOX_AGENT_SCOPE: AgentScope = 'all'

export function visibilityFor(scope: Scope, mode: AgentScope = INBOX_AGENT_SCOPE): SQL | undefined {
  if (mode === 'all' || scope.auth.role !== 'agent') return undefined
  return or(eq(leads.assignedTo, scope.auth.userId), isNull(leads.assignedTo))
}
