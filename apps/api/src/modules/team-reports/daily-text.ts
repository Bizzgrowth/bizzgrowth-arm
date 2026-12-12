import type { DemandGroup } from '@inmobiliaria/contracts'

/*
 * Texto del resumen diario al equipo (puro: plantilla fija, sin IA, costo cero). Formato de
 * WhatsApp (*negrita*); el correo de respaldo lo usa tal cual sin asteriscos. Con todo en cero
 * devuelve `null` (no se envía) o, si la inmobiliaria lo pidió, un mensaje corto.
 */

export interface DailyVisit {
  /** Hora local ya formateada («9:00 a. m.»). */
  time: string
  client: string
  property: string | null
  advisor: string | null
  status: string
}

export interface DailyData {
  /** Fecha local legible («sábado 6 de diciembre»). */
  dateLabel: string
  newLeads: number
  appointmentsToday: number
  appointmentsTomorrow: number
  waitingChats: number
  openEscalations: number
  criticalEscalations: number
  /** Visitas de hoy en orden (las primeras `MAX_VISITS`). */
  visits: DailyVisit[]
  /** «lo que piden y no hay» (solo el día de la semana elegido). */
  demand: DemandGroup[] | null
  /** Enlace al panel. */
  panelUrl: string
}

export const MAX_VISITS = 8
const MAX_DEMAND = 5

const STATUS_NOTE: Record<string, string> = {
  pending_approval: ' (espera al propietario)',
  confirmed: ' ✓',
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** ¿No hay nada que contar? */
export function dailyIsEmpty(d: DailyData): boolean {
  return (
    d.newLeads === 0 &&
    d.appointmentsToday === 0 &&
    d.appointmentsTomorrow === 0 &&
    d.waitingChats === 0 &&
    d.openEscalations === 0 &&
    !d.demand?.length
  )
}

export function buildDailyText(d: DailyData, opts: { sendWhenEmpty: boolean }): string | null {
  const title = `📋 *Resumen del día · ${d.dateLabel}*`
  if (dailyIsEmpty(d)) {
    return opts.sendWhenEmpty
      ? `${title}\nSin novedades: no hay clientes nuevos, citas, chats esperando ni escalaciones abiertas.`
      : null
  }
  const lines = [title, '']
  lines.push(`👤 Clientes nuevos (últimas 24 h): *${d.newLeads}*`)
  lines.push(`📅 Citas hoy: *${d.appointmentsToday}* · mañana: *${d.appointmentsTomorrow}*`)
  if (d.waitingChats > 0) {
    lines.push(`💬 Chats con el cliente esperando respuesta: *${d.waitingChats}*`)
  } else {
    lines.push('💬 Ningún cliente esperando respuesta')
  }
  if (d.openEscalations > 0) {
    const critical = d.criticalEscalations > 0 ? ` (${d.criticalEscalations} críticas)` : ''
    lines.push(`⚠️ Escalaciones abiertas: *${d.openEscalations}*${critical}`)
  } else {
    lines.push('✅ Sin escalaciones abiertas')
  }
  if (d.visits.length > 0) {
    lines.push('', '*Visitas de hoy*')
    for (const v of d.visits) {
      const where = v.property ? ` — ${v.property}` : ''
      const who = v.advisor ? ` (${v.advisor})` : ''
      lines.push(`• ${v.time} · ${v.client}${where}${who}${STATUS_NOTE[v.status] ?? ''}`)
    }
    const rest = d.appointmentsToday - d.visits.length
    if (rest > 0) lines.push(`• …y ${plural(rest, 'visita más', 'visitas más')}`)
  }
  if (d.demand?.length) {
    lines.push('', '*Lo que piden y no hay (últimos 7 días)*')
    for (const g of d.demand.slice(0, MAX_DEMAND)) {
      lines.push(`• ${plural(g.clients, 'cliente', 'clientes')}: ${g.label}`)
    }
  }
  lines.push('', `Panel: ${d.panelUrl}`)
  return lines.join('\n')
}
