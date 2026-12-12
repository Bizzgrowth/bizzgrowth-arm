import {
  DEMAND_REPORT_DAYS,
  type DemandGroup,
  TEAM_REPORT_DEFAULTS,
  type TeamReportSettings,
  type TeamReportsView,
  teamReportSettingsInputSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, daysAgo, json, requireAdmin, v1 } from './shared-b'

/*
 * Avisos al equipo de demostración: configuración en memoria (apagada), vista
 * previa con textos fijos y demanda insatisfecha de ejemplo que escala con el período.
 */

let settings: TeamReportSettings = structuredClone(TEAM_REPORT_DEFAULTS)
let updatedAt: string | null = null

const view = (): TeamReportsView => ({
  settings,
  timezone: 'America/Bogota',
  lastDailyAt: settings.daily.enabled ? daysAgo(1) : null,
  updatedAt,
})

const DAILY = `📋 *Resumen del día · lunes 7 de diciembre*

👤 Clientes nuevos (últimas 24 h): *4*
📅 Citas hoy: *3* · mañana: *2*
💬 Chats con el cliente esperando respuesta: *1*
✅ Sin escalaciones abiertas

*Visitas de hoy*
• 9:00 a. m. · Ana Pérez — Apartamento 305 Reserva del Molino (Laura) ✓
• 11:30 a. m. · Carlos Ruiz — Casa campestre Chía (Andrés)
• 3:00 p. m. · Marta Gil — Apartamento 101 Torre Arrayanes (Laura)

Panel: https://app.ejemplo.test/dashboard`

const HOT = `🔥 *Cliente caliente: Laura Gómez (ejemplo)*
• Pidió visitar o agendó una visita
• Preguntó por crédito o financiación
• Escribió 3 días distintos en los últimos 7 días
Busca: apartamento en venta, 3+ hab., Chía, hasta $350 M
Contáctalo pronto: está listo para avanzar.`

const BASE: Omit<DemandGroup, 'clients' | 'searches' | 'noResults' | 'lastAt' | 'key'>[] = [
  {
    operationType: 'sale',
    propertyType: 'apartment',
    city: 'Chía',
    zone: null,
    bedroomsMin: 3,
    priceMax: 350_000_000,
    label: 'apartamento en venta, 3+ hab., Chía, hasta $350 M',
  },
  {
    operationType: 'rent',
    propertyType: 'house',
    city: 'Chía',
    zone: null,
    bedroomsMin: 4,
    priceMax: 4_500_000,
    label: 'casa en arriendo, 4+ hab., Chía, hasta $4,5 M',
  },
  {
    operationType: 'sale',
    propertyType: 'land',
    city: 'Tabio',
    zone: null,
    bedroomsMin: null,
    priceMax: 200_000_000,
    label: 'lote en venta, Tabio, hasta $200 M',
  },
]

export const teamReportsHandlers: HttpHandler[] = [
  http.get(v1('/team-reports/settings'), async () => {
    await delay(250)
    return requireAdmin() ?? json(view())
  }),
  http.put(v1('/team-reports/settings'), async ({ request }) => {
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = teamReportSettingsInputSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    if (parsed.data.daily.enabled && parsed.data.daily.targetIds.length === 0) {
      return apiError(400, 'BAD_REQUEST', 'Elige al menos un destino para el resumen diario.')
    }
    settings = parsed.data
    updatedAt = new Date().toISOString()
    await delay(300)
    return json(view())
  }),
  http.post(v1('/team-reports/preview'), async () => {
    await delay(400)
    return requireAdmin() ?? json({ daily: DAILY, hotLead: HOT })
  }),
  http.get(v1('/team-reports/demand'), async ({ request }) => {
    await delay(300)
    const days = Number(new URL(request.url).searchParams.get('days') ?? 30)
    if (!(DEMAND_REPORT_DAYS as readonly number[]).includes(days)) {
      return apiError(400, 'VALIDATION_ERROR', 'Período inválido')
    }
    const k = days / 30
    const groups: DemandGroup[] = BASE.map((b, i) => {
      const clients = Math.max(1, Math.round((9 - i * 3) * k))
      return {
        ...b,
        key: `demo-${i}`,
        clients,
        searches: clients + 2,
        noResults: clients,
        lastAt: daysAgo(i + 1),
      }
    })
    return json({
      days,
      fewResultsMax: settings.demand.fewResultsMax,
      totalSearches: groups.reduce((n, g) => n + g.searches, 0),
      groups,
    })
  }),
]
