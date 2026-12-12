import {
  type AiAlertTarget,
  type DemandReport,
  TEAM_REPORT_DEFAULTS,
  type TeamReportSettings,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { mintTurnToken, type TurnMode } from '../../../src/modules/messaging/turn-token'
import { alertHotLeads } from '../../../src/modules/team-reports/hot-lead'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Demanda insatisfecha: la pasarela registra los CRITERIOS de las búsquedas reales del
 * Empleado IA (no las del chat de prueba ni las páginas siguientes), el tablero las ve agrupadas y
 * otra inmobiliaria no las ve.
 * Cliente caliente: señal de la IA (`update-lead` con `signals`) + cita + días distintos →
 * UN aviso personal al asesor asignado; no se repite en 24 h; sin asesor va a los destinos
 * elegidos; apagado = nada. Números y nombres ficticios.
 */

const SERVICE_KEY = 's'.repeat(40)
const provider = fakeProvider('evolution')
const clock = testClock()
const GROUP = '120363000000000238@g.us'
const ADVISOR_PHONE = '+573005550238'
let t: TestApp
let A: { client: Client; tenantId: string }
let B: { client: Client; tenantId: string }
let advisorId = ''
let group: AiAlertTarget

async function newLead(phone: string, name: string, assignedTo: string | null) {
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, lead_since, verified_at, verified_via, assigned_to)
    values (${A.tenantId}, ${phone}, ${name}, now() - interval '3 days', now(), 'origin', ${assignedTo})
    returning id`
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, last_message_role, last_inbound_at)
    values (${A.tenantId}, ${l?.id ?? ''}, 'user', now() - interval '5 minutes') returning id`
  return { leadId: l?.id ?? '', conversationId: c?.id ?? '', phone }
}

type Subject = Awaited<ReturnType<typeof newLead>>

async function bot(path: string, body: Record<string, unknown>, s: Subject, mode: TurnMode) {
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    {
      tenantId: A.tenantId,
      leadId: s.leadId,
      conversationId: s.conversationId,
      phone: s.phone,
      mode,
      deadline: null,
    },
    new Date(),
  )
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': A.tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify({ tenant_id: A.tenantId, ...body }),
  })
  return res.status
}

const hotSettings = (patch: Partial<TeamReportSettings['hotLead']>): TeamReportSettings => ({
  ...TEAM_REPORT_DEFAULTS,
  hotLead: { ...TEAM_REPORT_DEFAULTS.hotLead, enabled: true, ...patch },
})
const toAdvisor = () => provider.sent.filter((s) => s.kind === 'text' && s.to === ADVISOR_PHONE)
const toGroup = () => provider.sent.filter((s) => s.kind === 'group' && s.to === GROUP)

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  A = await registerTenant(t.app, 'Inmobiliaria Demanda A')
  B = await registerTenant(t.app, 'Inmobiliaria Demanda B')
  await connectDefaultChannel(t, A.tenantId)
  const agent = await addMember(t as unknown as IntApp, A.client, 'agent', 'Laura Asesora')
  advisorId = agent.id
  await t.admin`update public.users set phone = ${ADVISOR_PHONE} where id = ${advisorId}`
  group = (
    await A.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'group',
      value: GROUP,
      label: 'Equipo A',
      topics: ['appointments'],
    })
  ).body.data
})

beforeEach(() => {
  provider.clear()
  clock.set(new Date())
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('demanda insatisfecha ', () => {
  it('registra solo las búsquedas reales (primera página) y el tablero las agrupa', async () => {
    const people = await Promise.all(
      [1, 2, 3].map((i) => newLead(`+57300777023${i}`, `Cliente ${i}`, null)),
    )
    const filters = {
      operation_type: 'sale',
      property_type: 'apartment',
      city: 'Chía',
      bedrooms_min: 3,
      price_max: 340_000_000,
    }
    for (const p of people) {
      expect(await bot('search-properties', { filters }, p, 'live')).toBe(200)
    }
    const first = people[0] as Subject
    // El mismo cliente con otra forma de escribir la ciudad: mismo pedido, no otro cliente.
    await bot('search-properties', { filters: { ...filters, city: 'CHIA' } }, first, 'live')
    // Ni el chat de prueba ni «ver más» cuentan.
    await bot('search-properties', { filters }, first, 'test')
    await bot('search-properties', { filters, offset: 5 }, first, 'live')
    const [n] = await t.admin<{ n: number; text: number }[]>`
      select count(*)::int as n from public.assistant_property_searches where tenant_id = ${A.tenantId}`
    expect(n?.n).toBe(4)

    const res = await A.client.get<DemandReport>('/v1/team-reports/demand?days=7')
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.data.groups[0]).toMatchObject({
      clients: 3,
      searches: 4,
      label: 'apartamento en venta, 3+ hab., Chía, hasta $350 M',
    })
  })

  it('otra inmobiliaria no ve nada de esto', async () => {
    const res = await B.client.get<DemandReport>('/v1/team-reports/demand?days=90')
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ totalSearches: 0, groups: [] })
  })

  it('período inválido: 400', async () => {
    expect((await A.client.get('/v1/team-reports/demand?days=13')).status).toBe(400)
  })
})

describe('cliente caliente ', () => {
  let hot: Subject

  it('apagado: no avisa aunque el cliente esté caliente', async () => {
    hot = await newLead('+573008880238', 'Pedro Caliente', advisorId)
    expect(
      await bot('update-lead', { lead_id: hot.leadId, signals: ['financing'] }, hot, 'live'),
    ).toBe(200)
    await t.admin`insert into public.appointments (tenant_id, lead_id, scheduled_at, status)
      values (${A.tenantId}, ${hot.leadId}, now() + interval '2 days', 'scheduled')`
    expect(await alertHotLeads(t.deps, clock.now())).toBe(0)
    expect(toAdvisor()).toEqual([])
  })

  it('encendido: UN aviso personal al asesor asignado con las señales', async () => {
    expect((await A.client.put('/v1/team-reports/settings', hotSettings({}))).status).toBe(200)
    expect(await alertHotLeads(t.deps, clock.now())).toBe(1)
    expect(toAdvisor()).toHaveLength(1)
    const text = toAdvisor()[0]?.text ?? ''
    expect(text).toContain('Cliente caliente: Pedro Caliente')
    expect(text).toContain('Pidió visitar o agendó una visita')
    expect(text).toContain('Preguntó por crédito o financiación')
    expect(text).toMatch(/\/bandeja\?c=[0-9a-f-]{36}/)
    // Personal: no va al grupo del equipo.
    expect(toGroup()).toEqual([])
  })

  it('no se repite en 24 h; pasado ese tiempo, con actividad nueva, vuelve a avisar', async () => {
    expect(await alertHotLeads(t.deps, clock.now())).toBe(0)
    clock.set(new Date(Date.now() + 25 * 3_600_000))
    await t.admin`update public.conversations set last_inbound_at = ${clock.now()}
      where id = ${hot.conversationId}`
    expect(await alertHotLeads(t.deps, clock.now())).toBe(1)
    expect(toAdvisor()).toHaveLength(1)
  })

  it('una sola señal no basta con el umbral por defecto (2)', async () => {
    const one = await newLead('+573008881238', 'Solo Pregunta', advisorId)
    await bot('update-lead', { lead_id: one.leadId, signals: ['financing'] }, one, 'live')
    expect(await alertHotLeads(t.deps, clock.now())).toBe(0)
    // Con umbral 1, sí.
    await A.client.put('/v1/team-reports/settings', hotSettings({ minSignals: 1 }))
    expect(await alertHotLeads(t.deps, clock.now())).toBe(1)
  })

  it('sin asesor asignado: va a los destinos elegidos', async () => {
    await A.client.put('/v1/team-reports/settings', hotSettings({ targetIds: [group.id] }))
    const free = await newLead('+573008882238', 'Sin Asesor', null)
    await bot('update-lead', { lead_id: free.leadId, signals: ['visit_request'] }, free, 'live')
    await bot('update-lead', { lead_id: free.leadId, signals: ['financing'] }, free, 'live')
    expect(await alertHotLeads(t.deps, clock.now())).toBe(1)
    expect(toGroup()).toHaveLength(1)
    expect(toGroup()[0]?.text).toContain('No tiene asesor asignado')
    expect(toAdvisor()).toEqual([])
  })

  it('una señal desconocida de la IA se rechaza (400) y nada se guarda', async () => {
    const x = await newLead('+573008883238', 'Señal Rara', null)
    expect(await bot('update-lead', { lead_id: x.leadId, signals: ['urgent'] }, x, 'live')).toBe(
      400,
    )
    const [row] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.lead_signals where lead_id = ${x.leadId}`
    expect(row?.n).toBe(0)
  })
})
