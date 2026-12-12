import type { LeadPreferences, LeadScoreBreakdown, LeadStatus } from '@inmobiliaria/contracts'

/*
 * Puntaje calculado del lead (v1 lo calculaba en el cliente, `lib/utils/lead-score.ts`).
 * Misma escala 0–100 y mismos pesos de v1:
 *   etapa (0–20) · propiedades vistas (0–15, 5 c/u) · citas (0–20, 10 c/u) ·
 *   perfil (0–35 = nombre/correo/teléfono 5 c/u + presupuesto 10 + tipo de operación 10) ·
 *   recencia (0–10: ≤7 días 10, ≤14 días 7, ≤30 días 4).
 * El `score` guardado en la BD es otro dato (lo ajustan el bot o el asesor); este es de apoyo.
 */

const STAGE: Record<LeadStatus, number> = {
  new: 5,
  contacted: 8,
  qualified: 12,
  interested: 15,
  negotiating: 18,
  won: 20,
  lost: 0,
}

/** Umbral de v1: un puntaje > 40 califica automáticamente a un lead nuevo. */
export const AUTO_QUALIFY_SCORE = 40

export function scoreLabel(value: number): LeadScoreBreakdown['label'] {
  if (value >= 80) return 'Muy alto'
  if (value >= 60) return 'Alto'
  if (value >= 40) return 'Medio'
  if (value >= 20) return 'Bajo'
  return 'Muy bajo'
}

export interface ScoreInput {
  status: LeadStatus
  name: string | null
  email: string | null
  phone: string | null
  preferences: LeadPreferences
  propertyViews: number
  appointments: number
  lastContactAt: Date | null
}

export function computeLeadScore(i: ScoreInput, now: Date = new Date()): LeadScoreBreakdown {
  const stage = STAGE[i.status] ?? 0
  const propertyViews = Math.min(i.propertyViews * 5, 15)
  const appointments = Math.min(i.appointments * 10, 20)
  let profile = 0
  if (i.name) profile += 5
  if (i.email) profile += 5
  if (i.phone) profile += 5
  if (i.preferences.budget_min || i.preferences.budget_max) profile += 10
  if (i.preferences.operation_type) profile += 10
  let recency = 0
  if (i.lastContactAt) {
    const days = Math.floor((now.getTime() - i.lastContactAt.getTime()) / 86_400_000)
    if (days <= 7) recency = 10
    else if (days <= 14) recency = 7
    else if (days <= 30) recency = 4
  }
  const value = Math.min(100, stage + propertyViews + appointments + profile + recency)
  return {
    value,
    label: scoreLabel(value),
    parts: { stage, propertyViews, appointments, profile, recency },
  }
}

/**
 * Regla de v1 (`score > 40 → qualified`), corregida: solo promueve a un lead en `new` y solo
 * si no se envió un estado explícito (v1 podía degradar a "qualified" un lead en negociación).
 */
export function autoQualify(
  currentStatus: LeadStatus,
  score: number | undefined,
  explicitStatus: LeadStatus | undefined,
): LeadStatus | undefined {
  if (explicitStatus !== undefined || score === undefined) return explicitStatus
  return currentStatus === 'new' && score > AUTO_QUALIFY_SCORE ? 'qualified' : undefined
}
