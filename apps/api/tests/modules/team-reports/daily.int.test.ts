import {
  type AiAlertTarget,
  TEAM_REPORT_DEFAULTS,
  type TeamReportPreview,
  type TeamReportSettings,
  type TeamReportsView,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
} from '../../../src/integrations/testing'
import { GENERIC_NOT_FOUND } from '../../../src/middleware/error-handler'
import { sendDueDailySummaries } from '../../../src/modules/team-reports/daily'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Resumen diario al equipo: configuración (solo el admin, destinos propios, auditoría),
 * permisos de las rutas, vista previa, envío al grupo el día y la hora elegidos en la zona de la
 * inmobiliaria, una sola vez, apagado = nada, sin novedades = nada (por defecto) y aislamiento
 * entre inmobiliarias. Números, grupos y nombres ficticios.
 */

const provider = fakeProvider('evolution')
const GROUP = '120363000000000231@g.us'
const URL = '/v1/team-reports/settings'
// Lunes: 07:45 en Bogotá = 12:45 UTC.
const MONDAY_0745 = new Date('2026-12-07T12:45:00Z')
let t: TestApp
let A: { client: Client; tenantId: string }
let B: { client: Client; tenantId: string }
let group: AiAlertTarget
let foreign: AiAlertTarget

const toGroup = () => provider.sent.filter((s) => s.kind === 'group' && s.to === GROUP)
const settings = (patch: Partial<TeamReportSettings['daily']>): TeamReportSettings => ({
  ...TEAM_REPORT_DEFAULTS,
  daily: {
    ...TEAM_REPORT_DEFAULTS.daily,
    targetIds: [group.id],
    enabled: true,
    days: [1, 2, 3, 4, 5],
    ...patch,
  },
})
const save = (s: TeamReportSettings, c = A.client) => c.put<TeamReportsView>(URL, s)

beforeAll(async () => {
  t = await buildTestApp({ provider })
  A = await registerTenant(t.app, 'Inmobiliaria Resumen A')
  B = await registerTenant(t.app, 'Inmobiliaria Resumen B')
  await connectDefaultChannel(t, A.tenantId)
  const g = await A.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
    kind: 'group',
    value: GROUP,
    label: 'Equipo A',
    topics: ['attention'],
  })
  expect(g.status, JSON.stringify(g.body)).toBe(201)
  group = g.body.data
  foreign = (
    await B.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'email',
      value: 'equipo-b@ejemplo.test',
      topics: ['attention'],
    })
  ).body.data
  // Datos de A relativos al lunes 07:45 (Bogotá): un cliente nuevo, una visita hoy a las 3 p. m.,
  // un chat esperando respuesta y una escalación crítica abierta.
  const [lead] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, lead_since, verified_at, verified_via)
    values (${A.tenantId}, '+573001110231', 'Ana Prueba', ${new Date(MONDAY_0745.getTime() - 3_600_000)},
      now(), 'origin') returning id`
  const leadId = lead?.id ?? ''
  await t.admin`insert into public.appointments (tenant_id, lead_id, scheduled_at, status)
    values (${A.tenantId}, ${leadId}, '2026-12-07T20:00:00Z', 'scheduled')`
  await t.admin`insert into public.conversations (tenant_id, lead_id, last_message_role, last_inbound_at, last_message_at)
    values (${A.tenantId}, ${leadId}, 'user', ${new Date(MONDAY_0745.getTime() - 3_600_000)},
      ${new Date(MONDAY_0745.getTime() - 3_600_000)})`
  await t.admin`insert into public.escalations (tenant_id, lead_id, reason, priority, status)
    values (${A.tenantId}, ${leadId}, 'Quiere hablar con una persona', 'critical', 'open')`
})

beforeEach(() => provider.clear())

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('configuración y permisos ', () => {
  it('sin configurar: todo apagado', async () => {
    const res = await A.client.get<TeamReportsView>(URL)
    expect(res.status).toBe(200)
    expect(res.body.data.settings).toEqual(TEAM_REPORT_DEFAULTS)
    expect(res.body.data.settings.daily.enabled).toBe(false)
    expect(res.body.data.settings.hotLead.enabled).toBe(false)
    expect(res.body.data).toMatchObject({ timezone: 'America/Bogota', lastDailyAt: null })
  })

  it('encendido sin destinos o con un destino de otra inmobiliaria: 400', async () => {
    const empty = await save(settings({ targetIds: [] }))
    expect(empty.status).toBe(400)
    const other = await save(settings({ targetIds: [foreign.id] }))
    expect(other.status).toBe(400)
    expect(other.body.error.message).toContain('no existe')
  })

  it('guarda, deja auditoría y la otra inmobiliaria no lo ve', async () => {
    const res = await save(settings({ days: [5, 1, 1, 2, 3, 4] }))
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.data.settings.daily).toMatchObject({ enabled: true, days: [1, 2, 3, 4, 5] })
    const [row] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'team_reports.updated'`
    expect(row?.n).toBe(1)
    const b = await B.client.get<TeamReportsView>(URL)
    expect(b.body.data.settings.daily.enabled).toBe(false)
  })

  it('asesor 403 y «solo lectura» 404 en la configuración y la vista previa', async () => {
    const agent = await addMember(t as unknown as IntApp, A.client, 'agent')
    const ro = await addMember(t as unknown as IntApp, A.client, 'read_only')
    for (const [client, denied] of [
      [agent.client, 403],
      [ro.client, 404],
    ] as const) {
      for (const res of [
        await client.get(URL),
        await client.put(URL, TEAM_REPORT_DEFAULTS),
        await client.post('/v1/team-reports/preview', {}),
      ]) {
        expect(res.status).toBe(denied)
        if (denied === 404) expect(res.body).toMatchObject(GENERIC_NOT_FOUND)
      }
      // La demanda (agregada, sin datos personales) es del tablero: la ven todos los roles.
      expect((await client.get('/v1/team-reports/demand?days=30')).status).toBe(200)
    }
  })

  it('campo no reconocido: 400', async () => {
    const res = await A.client.put(URL, { ...TEAM_REPORT_DEFAULTS, extra: true })
    expect(res.status).toBe(400)
  })
})

describe('vista previa', () => {
  it('arma el resumen de hoy con los datos reales y un ejemplo de cliente caliente', async () => {
    const res = await A.client.post<TeamReportPreview>('/v1/team-reports/preview', {
      settings: settings({ sendWhenEmpty: true }),
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.data.daily).toContain('Resumen del día')
    expect(res.body.data.hotLead).toContain('Cliente caliente: Laura Gómez (ejemplo)')
  })
})

describe('envío del resumen ', () => {
  it('el día y la hora elegidos: UN mensaje al grupo con las cifras', async () => {
    await save(settings({}))
    // Sábado: no es un día elegido.
    expect(await sendDueDailySummaries(t.deps, new Date('2026-12-05T12:45:00Z'))).toBe(0)
    // Lunes 07:00: aún no es la hora.
    expect(await sendDueDailySummaries(t.deps, new Date('2026-12-07T12:00:00Z'))).toBe(0)
    expect(toGroup()).toEqual([])
    expect(await sendDueDailySummaries(t.deps, MONDAY_0745)).toBe(1)
    expect(toGroup()).toHaveLength(1)
    const text = toGroup()[0]?.text ?? ''
    expect(text).toContain('Resumen del día · lunes 7 de diciembre')
    expect(text).toContain('Clientes nuevos (últimas 24 h): *1*')
    expect(text).toContain('Citas hoy: *1* · mañana: *0*')
    expect(text).toContain('esperando respuesta: *1*')
    expect(text).toContain('Escalaciones abiertas: *1* (1 críticas)')
    expect(text).toMatch(/3:00\s?p\.\s?m\. · Ana Prueba/)
    // La otra inmobiliaria no recibe nada ni aparece nada suyo.
    expect(provider.sent.filter((s) => s.kind === 'group')).toHaveLength(1)
  })

  it('no se repite el mismo día (otra pasada o un reintento)', async () => {
    expect(await sendDueDailySummaries(t.deps, new Date('2026-12-07T13:00:00Z'))).toBe(0)
    expect(toGroup()).toEqual([])
    const view = await A.client.get<TeamReportsView>(URL)
    expect(view.body.data.lastDailyAt).not.toBeNull()
  })

  it('la hora se lee en la zona horaria de la inmobiliaria', async () => {
    await t.admin`update public.tenants set settings = jsonb_set(settings, '{timezone}', '"America/Mexico_City"')
      where id = ${A.tenantId}`
    // Martes 12:45 UTC = 06:45 en Ciudad de México: aún no; 13:45 UTC = 07:45: sí.
    expect(await sendDueDailySummaries(t.deps, new Date('2026-12-08T12:45:00Z'))).toBe(0)
    expect(await sendDueDailySummaries(t.deps, new Date('2026-12-08T13:45:00Z'))).toBe(1)
    await t.admin`update public.tenants set settings = jsonb_set(settings, '{timezone}', '"America/Bogota"')
      where id = ${A.tenantId}`
  })

  it('apagado: nada', async () => {
    await save({ ...settings({}), daily: { ...settings({}).daily, enabled: false } })
    expect(await sendDueDailySummaries(t.deps, new Date('2026-12-09T12:45:00Z'))).toBe(0)
    expect(toGroup()).toEqual([])
  })

  it('sin novedades y sin «enviar aunque no haya nada»: no se envía', async () => {
    await t.admin`update public.escalations set status = 'resolved' where tenant_id = ${A.tenantId}`
    await t.admin`update public.conversations set last_message_role = 'assistant' where tenant_id = ${A.tenantId}`
    await save(settings({}))
    // Jueves: el cliente ya no es nuevo y no hay citas.
    expect(await sendDueDailySummaries(t.deps, new Date('2026-12-10T12:45:00Z'))).toBe(0)
    expect(toGroup()).toEqual([])
    const [row] = await t.admin<{ details: { skipped?: string } }[]>`
      select details from public.team_report_sends
      where tenant_id = ${A.tenantId} and kind = 'daily' and subject_key = '2026-12-10'`
    expect(row?.details.skipped).toBe('empty')
    // Con la opción encendida, el viernes sale un mensaje corto.
    await save(settings({ sendWhenEmpty: true }))
    expect(await sendDueDailySummaries(t.deps, new Date('2026-12-11T12:45:00Z'))).toBe(1)
    expect(toGroup()[0]?.text).toContain('Sin novedades')
  })
})
