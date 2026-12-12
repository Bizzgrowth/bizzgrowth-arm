import type { HotLeadSignal, TeamHotLead } from '@inmobiliaria/contracts'
import { demandLabel, priceBucket } from './demand-group'

/*
 * Cliente caliente (puro): qué señales cumple un lead y el texto del aviso. Las señales son
 * DATOS estructurados, nunca texto del chat: la cita creada, la señal que marcó el Empleado IA
 * (`lead_signals`: pidió visita, preguntó por crédito/financiación), los días distintos en que
 * escribió y las propiedades distintas que se le mostraron, todo dentro de la ventana.
 */

export interface LeadActivity {
  visit: boolean
  financing: boolean
  activeDays: number
  properties: number
}

export function hotSignals(
  a: LeadActivity,
  cfg: Pick<TeamHotLead, 'returnDays' | 'propertiesMin'>,
): HotLeadSignal[] {
  const out: HotLeadSignal[] = []
  if (a.visit) out.push('visit')
  if (a.financing) out.push('financing')
  if (a.activeDays >= cfg.returnDays) out.push('returning')
  if (a.properties >= cfg.propertiesMin) out.push('properties')
  return out
}

export const isHot = (signals: HotLeadSignal[], cfg: Pick<TeamHotLead, 'minSignals'>) =>
  signals.length >= cfg.minSignals

/** Lo que busca según las preferencias guardadas del lead (o null si no dijo nada útil). */
export function wantsLabel(prefs: unknown): string | null {
  if (!prefs || typeof prefs !== 'object') return null
  const p = prefs as Record<string, unknown>
  const type = Array.isArray(p.property_type) ? p.property_type[0] : p.property_type
  const zone = Array.isArray(p.zones) ? p.zones[0] : null
  const g = {
    operationType:
      p.operation_type === 'sale' || p.operation_type === 'rent' ? p.operation_type : null,
    propertyType: typeof type === 'string' ? type : null,
    city: typeof p.city === 'string' && p.city.trim() ? p.city.trim() : null,
    zone: typeof zone === 'string' && zone.trim() ? zone.trim() : null,
    bedroomsMin: typeof p.bedrooms_min === 'number' ? p.bedrooms_min : null,
    priceMax: typeof p.budget_max === 'number' ? priceBucket(p.budget_max) : null,
  }
  if (!Object.values(g).some((v) => v !== null)) return null
  return demandLabel(g)
}

const SIGNAL_LINE: Record<HotLeadSignal, (a: LeadActivity, windowDays: number) => string> = {
  visit: () => 'Pidió visitar o agendó una visita',
  financing: () => 'Preguntó por crédito o financiación',
  returning: (a, w) => `Escribió ${a.activeDays} días distintos en los últimos ${w} días`,
  properties: (a) => `Vio ${a.properties} propiedades`,
}

export function hotLeadText(p: {
  name: string
  signals: HotLeadSignal[]
  activity: LeadActivity
  windowDays: number
  wants: string | null
  phone: string | null
  chatUrl: string | null
  /** Sin asesor asignado (va al grupo): se pide que alguien lo tome. */
  unassigned: boolean
}): string {
  const lines = [`🔥 *Cliente caliente: ${p.name}*`]
  for (const s of p.signals) lines.push(`• ${SIGNAL_LINE[s](p.activity, p.windowDays)}`)
  if (p.wants) lines.push(`Busca: ${p.wants}`)
  if (p.phone) lines.push(`Celular: ${p.phone}`)
  if (p.chatUrl) lines.push(`Chat: ${p.chatUrl}`)
  lines.push(
    p.unassigned
      ? 'No tiene asesor asignado: que alguien lo tome y lo contacte pronto.'
      : 'Contáctalo pronto: está listo para avanzar.',
  )
  return lines.join('\n')
}
