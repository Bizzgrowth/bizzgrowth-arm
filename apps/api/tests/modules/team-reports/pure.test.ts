import { TEAM_REPORT_DEFAULTS } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { buildDailyText, type DailyData } from '../../../src/modules/team-reports/daily-text'
import {
  demandLabel,
  groupDemand,
  normalizePlace,
  priceBucket,
  type SearchRow,
} from '../../../src/modules/team-reports/demand-group'
import { hotSignals, isHot, wantsLabel } from '../../../src/modules/team-reports/hot-lead-text'
import { dailyDue, localParts } from '../../../src/modules/team-reports/schedule'

/*
 * Piezas puras de los avisos al equipo: cuándo sale el resumen (día, hora y zona
 * de la inmobiliaria), el texto con datos de ejemplo, la agrupación determinista de la demanda y
 * las señales de cliente caliente.
 */

const daily = { ...TEAM_REPORT_DEFAULTS.daily, enabled: true, time: '07:30', days: [1, 2, 3, 4, 5] }
// Lunes en Bogotá (UTC-5) = 12:45 UTC.
const MONDAY_0745_BOGOTA = new Date('2026-12-07T12:45:00Z')

describe('cuándo sale el resumen diario ', () => {
  it('fecha, día y minuto en la zona de la inmobiliaria', () => {
    expect(localParts(MONDAY_0745_BOGOTA, 'America/Bogota')).toEqual({
      date: '2026-12-07',
      weekday: 1,
      minutes: 7 * 60 + 45,
    })
    // La misma hora UTC ya es otro minuto en Madrid (13:45).
    expect(localParts(MONDAY_0745_BOGOTA, 'Europe/Madrid').minutes).toBe(13 * 60 + 45)
  })

  it('sale el día elegido, después de la hora y dentro de la ventana de atraso', () => {
    expect(dailyDue(daily, MONDAY_0745_BOGOTA, 'America/Bogota')).toEqual({
      dateKey: '2026-12-07',
      weekday: 1,
    })
    // 07:29: aún no.
    expect(dailyDue(daily, new Date('2026-12-07T12:29:00Z'), 'America/Bogota')).toBeNull()
    // 10:31 (3 h y 1 min después): ya no; el resumen de la mañana no sale a mediodía.
    expect(dailyDue(daily, new Date('2026-12-07T15:31:00Z'), 'America/Bogota')).toBeNull()
  })

  it('respeta los días de la semana y el apagado', () => {
    // Sábado Bogotá: el sábado no está elegido.
    expect(dailyDue(daily, new Date('2026-12-05T12:45:00Z'), 'America/Bogota')).toBeNull()
    expect(dailyDue({ ...daily, enabled: false }, MONDAY_0745_BOGOTA, 'America/Bogota')).toBeNull()
    expect(dailyDue({ ...daily, days: [] }, MONDAY_0745_BOGOTA, 'America/Bogota')).toBeNull()
  })

  it('la hora se lee en la zona de la inmobiliaria (Ciudad de México va una hora después)', () => {
    // 12:45 UTC = 06:45 en Ciudad de México: todavía no.
    expect(dailyDue(daily, MONDAY_0745_BOGOTA, 'America/Mexico_City')).toBeNull()
    expect(dailyDue(daily, new Date('2026-12-07T13:45:00Z'), 'America/Mexico_City')).not.toBeNull()
  })

  it('cerca de medianoche, la fecha es la local (no la UTC)', () => {
    // Domingo 23:10 en Bogotá = lunes 04:10 UTC.
    const p = localParts(new Date('2026-12-07T04:10:00Z'), 'America/Bogota')
    expect(p).toMatchObject({ date: '2026-12-06', weekday: 0 })
  })
})

const data: DailyData = {
  dateLabel: 'lunes 7 de diciembre',
  newLeads: 4,
  appointmentsToday: 3,
  appointmentsTomorrow: 2,
  waitingChats: 2,
  openEscalations: 1,
  criticalEscalations: 1,
  visits: [
    {
      time: '9:00 a. m.',
      client: 'Ana Pérez',
      property: 'Apto 302 Chía',
      advisor: 'Laura',
      status: 'confirmed',
    },
    { time: '11:30 a. m.', client: 'Juan', property: null, advisor: null, status: 'scheduled' },
  ],
  demand: null,
  panelUrl: 'https://app.test/dashboard',
}

describe('texto del resumen ', () => {
  it('arma el resumen con las cifras, las visitas de hoy y el enlace', () => {
    const text = buildDailyText(data, { sendWhenEmpty: false }) ?? ''
    expect(text).toContain('*Resumen del día · lunes 7 de diciembre*')
    expect(text).toContain('Clientes nuevos (últimas 24 h): *4*')
    expect(text).toContain('Citas hoy: *3* · mañana: *2*')
    expect(text).toContain('esperando respuesta: *2*')
    expect(text).toContain('Escalaciones abiertas: *1* (1 críticas)')
    expect(text).toContain('• 9:00 a. m. · Ana Pérez — Apto 302 Chía (Laura) ✓')
    expect(text).toContain('• 11:30 a. m. · Juan')
    // 3 citas hoy y solo 2 en la lista.
    expect(text).toContain('…y 1 visita más')
    expect(text).toContain('Panel: https://app.test/dashboard')
    expect(text).not.toContain('Lo que piden')
  })

  it('con todo en cero: nada (por defecto) o un mensaje corto si se pidió', () => {
    const empty: DailyData = {
      ...data,
      newLeads: 0,
      appointmentsToday: 0,
      appointmentsTomorrow: 0,
      waitingChats: 0,
      openEscalations: 0,
      criticalEscalations: 0,
      visits: [],
    }
    expect(buildDailyText(empty, { sendWhenEmpty: false })).toBeNull()
    const short = buildDailyText(empty, { sendWhenEmpty: true }) ?? ''
    expect(short).toContain('Sin novedades')
    expect(short.split('\n')).toHaveLength(2)
  })

  it('el día elegido suma «lo que piden y no hay»', () => {
    const rows = Array.from({ length: 9 }, (_, i) => search({ conversationId: `c${i}` }))
    const text =
      buildDailyText({ ...data, demand: groupDemand(rows, 2) }, { sendWhenEmpty: false }) ?? ''
    expect(text).toContain('*Lo que piden y no hay (últimos 7 días)*')
    expect(text).toContain('• 9 clientes: apartamento en venta, 3+ hab., Chía, hasta $350 M')
  })
})

function search(p: Partial<SearchRow> = {}): SearchRow {
  return {
    conversationId: 'c1',
    operationType: 'sale',
    propertyType: 'apartment',
    city: 'Chía',
    zone: null,
    bedroomsMin: 3,
    priceMax: 350_000_000,
    resultTotal: 0,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    ...p,
  }
}

describe('demanda insatisfecha agrupada ', () => {
  it('escalones de precio hacia arriba y lugares sin tildes ni mayúsculas', () => {
    expect(priceBucket(340_000_000)).toBe(350_000_000)
    expect(priceBucket(350_000_000)).toBe(350_000_000)
    expect(priceBucket(1_230_000_000)).toBe(1_500_000_000)
    expect(priceBucket(2_300_000)).toBe(2_500_000)
    expect(priceBucket(0)).toBeNull()
    expect(normalizePlace('  CHÍA  ')).toBe('chia')
    expect(normalizePlace('')).toBeNull()
  })

  it('junta los pedidos parecidos y cuenta clientes distintos (no búsquedas)', () => {
    const groups = groupDemand(
      [
        search({ conversationId: 'c1', city: 'Chía', priceMax: 340_000_000 }),
        search({ conversationId: 'c1', city: 'chia', priceMax: 350_000_000 }),
        search({ conversationId: 'c2', city: 'CHÍA', priceMax: 330_000_000, resultTotal: 1 }),
        search({ conversationId: 'c3', city: 'Chía', bedroomsMin: 2, priceMax: 280_000_000 }),
        // Con suficientes resultados no es demanda insatisfecha.
        search({ conversationId: 'c4', resultTotal: 8 }),
        // Sin ningún criterio no dice qué falta.
        search({
          conversationId: 'c5',
          operationType: null,
          propertyType: null,
          city: null,
          bedroomsMin: null,
          priceMax: null,
        }),
      ],
      2,
    )
    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({
      clients: 2,
      searches: 3,
      noResults: 2,
      city: 'Chía',
      priceMax: 350_000_000,
      label: 'apartamento en venta, 3+ hab., Chía, hasta $350 M',
    })
    expect(groups[1]).toMatchObject({ clients: 1, city: 'Chía', bedroomsMin: 2 })
  })

  it('el umbral de «pocos resultados» se respeta y el orden es estable', () => {
    const rows = [search({ resultTotal: 2 }), search({ conversationId: 'c2', resultTotal: 0 })]
    expect(groupDemand(rows, 0)[0]?.clients).toBe(1)
    expect(groupDemand(rows, 2)[0]?.clients).toBe(2)
    expect(groupDemand(rows, 2)).toEqual(groupDemand([...rows].reverse(), 2))
  })

  it('etiqueta legible con arriendo y zona', () => {
    expect(
      demandLabel({
        operationType: 'rent',
        propertyType: 'house',
        city: 'Bogotá',
        zone: 'Usaquén',
        bedroomsMin: null,
        priceMax: 2_500_000,
      }),
    ).toBe('casa en arriendo, Bogotá (Usaquén), hasta $2,5 M')
  })
})

describe('cliente caliente ', () => {
  const cfg = TEAM_REPORT_DEFAULTS.hotLead
  it('cuenta las señales con los umbrales configurados', () => {
    const quiet = { visit: false, financing: false, activeDays: 1, properties: 1 }
    expect(hotSignals(quiet, cfg)).toEqual([])
    const hot = { visit: true, financing: true, activeDays: 3, properties: 3 }
    expect(hotSignals(hot, cfg)).toEqual(['visit', 'financing', 'returning', 'properties'])
    expect(hotSignals({ ...quiet, activeDays: 2 }, { ...cfg, returnDays: 2 })).toEqual([
      'returning',
    ])
  })

  it('el umbral de señales decide (por defecto 2)', () => {
    expect(isHot(['visit'], cfg)).toBe(false)
    expect(isHot(['visit', 'financing'], cfg)).toBe(true)
    expect(isHot(['visit'], { minSignals: 1 })).toBe(true)
  })

  it('lo que busca sale de sus preferencias guardadas', () => {
    expect(
      wantsLabel({
        operation_type: 'sale',
        property_type: ['apartment'],
        zones: ['Centro'],
        city: 'Chía',
        budget_max: 340_000_000,
      }),
    ).toBe('apartamento en venta, Chía (Centro), hasta $350 M')
    expect(wantsLabel({})).toBeNull()
    expect(wantsLabel(null)).toBeNull()
  })
})
