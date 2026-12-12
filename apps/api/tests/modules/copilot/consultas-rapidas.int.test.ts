import { API_ROUTE_POLICIES } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { QUERY_PERMISSIONS } from '../../../src/modules/copilot/actions/registry'
import { keepIntro } from '../../../src/modules/copilot/actions/run-queries'
import { addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { LINKED, READER, resetBench, said } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'

/*
 * Copiloto listo para mostrarse: «¿qué citas tenemos esta semana?» (P7),
 * nada de referencias internas ni estados en inglés (P13), clientes con su estado (P14),
 * estadísticas reales del Dashboard (P15), enlaces solo cuando aplican (P22), varias preguntas en
 * un mensaje (B26) y la corrección de una propuesta aunque la lista se haya reordenado (B11).
 */

let b: CopilotBench
let propA = ''
let propB = ''
// Sábado en la noche: «esta semana» = hasta el domingo siguiente.
const SATURDAY_NIGHT = new Date('2027-01-09T20:00:00-05:00')
const pRef = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)
const lRef = (req: CopilotRunRequest, name: string) =>
  String(req.leads.find((l) => l.name === name)?.ref)
const INTERNAL = /\b[PLAEUO]\d{1,2}\b/

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Solo mira', phone: READER })
  await addMember(b.A.client, { name: 'Admin', phone: LINKED, canEdit: true, userId: b.A.userId })
  const props = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, bedrooms, view_count)
    values (${b.A.tenantId}, 'Apartamento 204 Torre Arrayanes', 'apartment', 'sale', 391000000, 'Chía', 'Cundinamarca', 3, 7),
           (${b.A.tenantId}, 'Apartamento 406 Reserva del Molino', 'apartment', 'sale', 425000000, 'Chía', 'Cundinamarca', 3, 2)
    returning id`
  propA = props[0]?.id ?? ''
  propB = props[1]?.id ?? ''
  const laura = await seedConversation(b.t, b.A.tenantId, {
    name: 'Laura Martínez',
    channelId: b.A.channelId,
  })
  const jorge = await seedConversation(b.t, b.A.tenantId, {
    name: 'Jorge Pérez',
    channelId: b.A.channelId,
  })
  await b.t.admin`update public.leads set status = 'interested' where id = ${laura.leadId}`
  await b.t.admin`update public.leads set status = 'negotiating' where id = ${jorge.leadId}`
  await b.t.admin`
    insert into public.lead_property_views (tenant_id, lead_id, property_id, source)
    values (${b.A.tenantId}, ${laura.leadId}, ${propB}, 'whatsapp_bot'),
           (${b.A.tenantId}, ${jorge.leadId}, ${propB}, 'whatsapp_bot')`
  await b.t.admin`
    insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status, assigned_to)
    values (${b.A.tenantId}, ${laura.leadId}, ${propA}, ${new Date('2027-01-12T10:00:00-05:00')}, 'scheduled', ${b.A.userId}),
           (${b.A.tenantId}, ${jorge.leadId}, ${propB}, ${new Date('2027-01-13T15:00:00-05:00')}, 'scheduled', ${b.A.userId})`
  // Otra inmobiliaria: nunca aparece.
  await seedConversation(b.t, b.B.tenantId, { name: 'Zoe Ajena', channelId: b.B.channelId })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  b.clock.set(SATURDAY_NIGHT)
})

describe('P7: citas de la semana', () => {
  it('period this_week (sábado en la noche) = las de la semana que viene; sin «A1»', async () => {
    b.copilot.reply = () => ({
      intent: 'query',
      ops: [{ action: 'list_appointments', params: { period: 'this_week' } }],
    })
    await b.receive(b.mention(b.A, 'qué citas tenemos esta semana?'))
    const text = said(b)
    expect(text).toContain('Laura Martínez')
    expect(text).toContain('Jorge Pérez')
    expect(text).toContain('del sábado, 9 de enero al domingo, 17 de enero')
    expect(text).not.toMatch(INTERNAL)
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  })

  it('from/to le ganan a date (la IA mandaba los dos y salía un solo día)', async () => {
    b.copilot.reply = () => ({
      intent: 'query',
      ops: [
        {
          action: 'list_appointments',
          params: { date: '2027-01-10', from: '2027-01-11', to: '2027-01-17' },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'citas de la semana'))
    expect(said(b)).toContain('Laura Martínez')
    expect(said(b)).toContain('Jorge Pérez')
  })

  it('un día sin citas nunca queda en un «no hay» seco: muestra las próximas reales', async () => {
    b.copilot.reply = () => ({
      intent: 'query',
      ops: [{ action: 'list_appointments', params: { date: '2027-01-10' } }],
    })
    await b.receive(b.mention(b.A, 'citas del domingo'))
    const text = said(b)
    expect(text).toContain('No hay citas del domingo, 10 de enero.')
    expect(text).toContain('Las próximas:')
    expect(text).toContain('Laura Martínez')
  })
})

describe('P13: referencias internas y estados en inglés', () => {
  it('el contexto lleva los estados en español y el texto de la IA sale con nombres', async () => {
    b.copilot.reply = (req) => ({
      intent: 'answer',
      text: `¿Cuál? (${pRef(req, 'Apartamento 204 Torre Arrayanes')}, ${pRef(req, 'Apartamento 406 Reserva del Molino')}). Laura Martínez (${lRef(req, 'Laura Martínez')}) está interested y la cita es scheduled`,
    })
    await b.receive(b.mention(b.A, 'cámbiale el precio al de 3 habitaciones'))
    const req = b.copilot.runs[0]
    expect(req?.leads.find((l) => l.name === 'Laura Martínez')?.status).toBe('Interesado')
    expect(req?.appointments[0]?.status).toBe('Agendada')
    const text = said(b)
    expect(text).toContain(
      '¿Cuál? (Apartamento 204 Torre Arrayanes, Apartamento 406 Reserva del Molino).',
    )
    expect(text).toContain('Laura Martínez está Interesado y la cita es Agendada')
    expect(text).not.toMatch(INTERNAL)
  })

  it('platform_only de algo ajeno (un poema) no lleva el enlace a /propiedades (P22)', async () => {
    b.copilot.reply = () => ({ intent: 'platform_only', text: 'Eso no lo hago por aquí.' })
    await b.receive(b.mention(b.A, 'escríbeme un poema'))
    expect(said(b)).toBe('Eso no lo hago por aquí.')
  })

  it('platform_only por campos de apartamentos sí lleva el enlace del panel', async () => {
    b.copilot.reply = () => ({
      intent: 'platform_only',
      text: 'Eso se cambia en la plataforma.',
      rejected_fields: ['images'],
    })
    await b.receive(b.mention(b.A, 'cambia las fotos por id'))
    expect(said(b)).toMatch(/plataforma\.\nhttp:\/\/\S+\/propiedades$/)
  })
})

describe('P14: clientes con su estado (list_leads)', () => {
  it('lista con estados en español, sin teléfonos ni otra inmobiliaria; «solo consultar» puede', async () => {
    b.copilot.reply = () => ({ intent: 'query', ops: [{ action: 'list_leads', params: {} }] })
    await b.receive(b.mention(b.A, 'qué clientes tenemos y en qué estado?', { phone: READER }))
    const text = said(b)
    expect(text).toMatch(/Clientes: 2 — (Interesado 1 · Negociando 1|Negociando 1 · Interesado 1)/)
    // (B06): por estado, del más avanzado al menos (negociando antes que interesado).
    expect(text).toMatch(
      /\*Negociando\*\n• \*Jorge Pérez\*[^\n]*\n\*Interesado\*\n• \*Laura Martínez\*/,
    )
    expect(text).not.toContain('Zoe')
    expect(text).not.toMatch(/\+57|\d{7,}/)
    expect(b.copilot.runs[0]?.capabilities.map((c) => c.name)).toEqual(
      expect.arrayContaining(['list_leads', 'stats']),
    )
  })

  it('filtro por estado con su nombre en español', async () => {
    b.copilot.reply = () => ({
      intent: 'query',
      ops: [{ action: 'list_leads', params: { status: 'negociación' } }],
    })
    await b.receive(b.mention(b.A, 'quiénes están en negociación?'))
    expect(said(b)).toContain('Clientes en «Negociando»: 1')
    expect(said(b)).not.toContain('Laura')
  })
})

describe('P15: estadísticas = las del Dashboard', () => {
  it('mismas cifras que GET /v1/dashboard/stats, con el interés por apartamento', async () => {
    const res = await b.A.client.get<{
      leads: { total: number }
      properties: { active: number; total: number }
      appointments: { upcoming: number }
    }>('/v1/dashboard/stats')
    const s = res.body.data
    b.copilot.reply = () => ({ intent: 'query', ops: [{ action: 'stats', params: {} }] })
    await b.receive(b.mention(b.A, 'cómo vamos?'))
    const text = said(b)
    expect(text).toContain(`👥 Clientes: *${s.leads.total}*`)
    expect(text).toContain(`próximas ${s.appointments.upcoming}`)
    expect(text).toContain(`Apartamentos activos: ${s.properties.active} de ${s.properties.total}`)
    expect(text).toContain('Conversión: todavía no hay negocios cerrados')
    expect(text).toMatch(/1\. \*Apartamento 406 Reserva del Molino\* — 2 clientes por WhatsApp/)
    expect(text).toContain('no las tengo por mes): 9')
    expect(text).not.toMatch(INTERNAL)
  })

  it('paridad de permisos: lo mismo que exige el panel', () => {
    expect(QUERY_PERMISSIONS.stats).toEqual([API_ROUTE_POLICIES['GET /v1/dashboard/stats']])
    expect(QUERY_PERMISSIONS.list_leads).toEqual([API_ROUTE_POLICIES['GET /v1/leads/board']])
  })
})

describe('B26: dos preguntas en un mensaje', () => {
  it('la respuesta de la IA (el precio) va primero y luego la consulta del servidor', async () => {
    b.copilot.reply = (req) => ({
      intent: 'query',
      text: `El ${pRef(req, 'Apartamento 406 Reserva del Molino')} está en $425.000.000.`,
      ops: [{ action: 'list_appointments', params: { period: 'this_week' } }],
    })
    await b.receive(b.mention(b.A, 'oye cuanto ta el 406 y q citas hay est semana'))
    const text = said(b)
    expect(text.startsWith('El Apartamento 406 Reserva del Molino está en $425.000.000.')).toBe(
      true,
    )
    expect(text).toContain('📅 Citas del sábado')
  })

  it('un texto de la IA sobre lo mismo que la consulta nunca llega (ni un «no hay citas»)', async () => {
    b.copilot.reply = () => ({
      intent: 'query',
      text: 'No hay citas esta semana.',
      ops: [{ action: 'list_appointments', params: { period: 'this_week' } }],
    })
    await b.receive(b.mention(b.A, 'qué citas tenemos esta semana?'))
    expect(said(b)).not.toContain('No hay citas esta semana')
    expect(said(b).startsWith('📅 Citas del sábado')).toBe(true)
    const list = [{ action: 'list_appointments' }]
    expect(keepIntro('Claro, estas son tus citas programadas:', list)).toBeNull()
    expect(keepIntro('Tienes 12 leads', [{ action: 'stats' }])).toBeNull()
    expect(keepIntro('El 406 está en $425.000.000.', list)).toBe('El 406 está en $425.000.000.')
  })
})

describe('B11: corregir la propuesta aunque la lista se reordene', () => {
  it('la propuesta pendiente llega a la IA con las referencias del turno nuevo', async () => {
    b.clock.set(new Date())
    // La base fija updated_at = now() al actualizar: cada cambio en su transacción, en orden.
    await b.t.admin`update public.properties set city = city where id = ${propA}`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: {
            property: pRef(req, 'Apartamento 204 Torre Arrayanes'),
            changes: { price: 395000000 },
          },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'cambia el precio del 204 a 395 millones'))
    const before = pRef(b.copilot.runs[0] as CopilotRunRequest, 'Apartamento 204 Torre Arrayanes')
    // Otra persona cambia el 406: la lista (por fecha de cambio) se reordena.
    await b.t.admin`update public.properties set city = city where id = ${propB}`
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.A, 'no perdón, 390'))
    const second = b.copilot.runs[1] as CopilotRunRequest
    const now = pRef(second, 'Apartamento 204 Torre Arrayanes')
    expect(now).not.toBe(before)
    const pendingOps = (second.pending as { ops: { params: { property?: string } }[] }).ops
    expect(pendingOps[0]?.params.property).toBe(now)
  })
})
