import {
  type Automation,
  automationSchema,
  DEFAULT_AUTOMATIONS,
  PANEL_AUTOMATION_TYPES,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let readerA: Client

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Automatiza A ${uniq()}`)
  B = await registerTenant(t.app, `Automatiza B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent')).client
  readerA = (await addMember(t, A.client, 'read_only')).client
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('automatizaciones', () => {
  it('GET devuelve las del panel (crea las filas faltantes); agente y read_only no ven el módulo (404)', async () => {
    expect((await agentA.get('/v1/automations')).status).toBe(404)
    expect((await readerA.get('/v1/automations')).status).toBe(404)
    await t.admin`delete from public.tenant_automations
      where tenant_id = ${A.tenantId} and type in ('cold_followup', 'retry_queue')`
    const res = await A.client.get<{ items: Automation[] }>('/v1/automations')
    expect(res.status).toBe(200)
    const items = res.body.data.items.map((a) => automationSchema.parse(a))
    // `reminders` se retiró del panel (lo manda el nodo Recordatorios del asistente).
    expect(items.map((a) => a.type)).toEqual([...PANEL_AUTOMATION_TYPES])
    // escriben a clientes → nacen APAGADAS. `followup` (retirada) no se lista.
    expect(items.find((a) => a.type === 'cold_followup')).toMatchObject({
      enabled: false,
      config: { days: 2 },
    })
    expect(items.find((a) => a.type === 'visit_survey')).toMatchObject({
      enabled: false,
      config: { delay_hours: 2 },
    })
    expect(DEFAULT_AUTOMATIONS.cold_followup.enabled).toBe(false)
    expect(items.some((a) => (a.type as string) === 'followup')).toBe(false)
    const [n] = await t.admin`select count(*)::int as n from public.tenant_automations
      where tenant_id = ${A.tenantId}`
    expect(n?.n).toBe(Object.keys(DEFAULT_AUTOMATIONS).length)
  })

  it('PATCH fusiona y valida el config del tipo; PUT es alias', async () => {
    const res = await A.client.patch<Automation>('/v1/automations/cold_followup', {
      enabled: true,
      config: { days: 3 },
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      type: 'cold_followup',
      enabled: true,
      config: { days: 3 },
    })
    const survey = await A.client.patch<Automation>('/v1/automations/visit_survey', {
      config: { delay_hours: 4 },
    })
    expect(survey.body.data).toMatchObject({ enabled: false, config: { delay_hours: 4 } })
    const put = await A.client.call<Automation>('PUT', '/v1/automations/auto_despause', {
      json: { config: { hours: 48 } },
    })
    expect(put.body.data).toMatchObject({ enabled: true, config: { hours: 48 } })
    const [audit] = await t.admin`select diff from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'automation.updated' order by created_at limit 1`
    expect(audit?.diff).toMatchObject({
      type: 'cold_followup',
      enabled: { from: false, to: true },
      days: { from: 2, to: 3 },
    })
  })

  it('config inválido → 400 (rango, tipo, orden de seguimientos, campos desconocidos, NaN)', async () => {
    const bad: [string, unknown][] = [
      ['retry_queue', { max_retries: 0 }],
      ['retry_queue', { max_retries: 11 }],
      ['unanswered_escalation', { minutes: 2 }],
      ['expire_approvals', { hours: 'mucho' }],
      ['followup', { first_hours: 6 }],
      ['cold_followup', { days: 0 }],
      ['cold_followup', { days: 15 }],
      ['visit_survey', { delay_hours: 49 }],
      ['visit_survey', { first_hours: 2 }],
      ['reminders', { remind_2h: true }],
      ['auto_despause', { hours: 1.5 }],
    ]
    for (const [type, config] of bad) {
      const res = await A.client.patch(`/v1/automations/${type}`, { config })
      expect(res.status, `${type} ${JSON.stringify(config)}`).toBe(400)
    }
    expect((await A.client.patch('/v1/automations/inventada', { enabled: true })).status).toBe(400)
    expect((await A.client.patch('/v1/automations/reminders', {})).status).toBe(400)
    const after = await A.client.get<{ items: Automation[] }>('/v1/automations')
    expect(after.body.data.items.find((a) => a.type === 'retry_queue')?.config).toEqual({
      max_retries: 5,
    })
  })

  it('solo admin edita (agente y read_only → 404 genérico); B no ve los cambios de A', async () => {
    expect((await agentA.patch('/v1/automations/reminders', { enabled: false })).status).toBe(404)
    expect((await readerA.patch('/v1/automations/reminders', { enabled: false })).status).toBe(404)
    // las que escriben a clientes, igual (permiso `automations:manage`).
    expect((await agentA.patch('/v1/automations/cold_followup', { enabled: true })).status).toBe(
      404,
    )
    expect((await readerA.patch('/v1/automations/visit_survey', { enabled: true })).status).toBe(
      404,
    )
    const bList = await B.client.get<{ items: Automation[] }>('/v1/automations')
    expect(bList.body.data.items.find((a) => a.type === 'cold_followup')?.enabled).toBe(false)
    const b = await B.client.get<{ items: Automation[] }>('/v1/automations')
    expect(b.body.data.items.find((a) => a.type === 'auto_despause')?.config).toEqual({ hours: 24 })
  })
})
