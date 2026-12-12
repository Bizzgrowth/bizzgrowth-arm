import {
  bogotaDate,
  CONSENT_TEXTS,
  type ConsentRecord,
  type DataRequest,
  dataRequestDueOn,
  type LeadDetail,
  type LeadExport,
  leadExportSchema,
  type Paginated,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { contactHash, contactHashKeys } from '../../../src/modules/data-rights/contact-hash'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * derechos de los titulares desde el panel (Ley 1581).
 *  - Alta manual: exige declarar la autorización del titular (400 sin ella) y la deja como
 *    evidencia (`manual_entry`, canal panel, quién la declaró).
 *  - Solicitudes (consulta/reclamo) con vencimiento en días hábiles, leyenda en el lead,
 *    prórroga única y cierre; revocatoria registrada en el panel → evidencia + exclusión.
 *  - Exportación de los datos del titular: solo admin, auditada; otro tenant → 404.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let readerA: Client
let n = 0
const phone = () => `+5730077${String(Date.now()).slice(-3)}${String(++n).padStart(2, '0')}`

async function newLead(c: Client, body: Record<string, unknown> = {}) {
  const res = await c.post<LeadDetail>('/v1/leads', {
    phone: phone(),
    name: `Titular ${uniq()}`,
    dataAuthorization: true,
    ...body,
  })
  if (res.status !== 201) throw new Error(`alta falló: ${JSON.stringify(res.body)}`)
  return res.body.data
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Derechos A ${uniq()}`)
  B = await registerTenant(t.app, `Derechos B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent')).client
  readerA = (await addMember(t, A.client, 'read_only')).client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('alta manual con autorización del titular', () => {
  it('sin la declaración → 400 claro; no se crea nada', async () => {
    const p = phone()
    const res = await agentA.post('/v1/leads', { phone: p, name: 'Sin autorización' })
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
    expect(JSON.stringify(res.body.error.details)).toContain('dataAuthorization')
    expect(res.body.error.message + JSON.stringify(res.body.error.details)).toMatch(
      /autorización del titular/,
    )
    const rows = await t.admin`select 1 from public.leads where tenant_id = ${A.tenantId}
      and phone = ${p}`
    expect(rows).toHaveLength(0)
    expect((await agentA.post('/v1/leads', { phone: p, dataAuthorization: false })).status).toBe(
      400,
    )
  })

  it('con la declaración: evidencia `manual_entry` (panel, quién la declaró, sin IP)', async () => {
    const lead = await newLead(agentA)
    const res = await A.client.get<{ items: ConsentRecord[] }>(`/v1/leads/${lead.id}/consents`)
    expect(res.status).toBe(200)
    expect(res.body.data.items).toHaveLength(1)
    const [c] = res.body.data.items
    expect(c).toMatchObject({
      purpose: 'manual_entry',
      event: 'granted',
      channel: 'panel',
      consentVersion: CONSENT_TEXTS.manual_entry.version,
      document: 'transmission',
      ip: null,
    })
    const [row] = await t.admin<{ declared_by: string; api_key_id: string | null }[]>`
      select declared_by, api_key_id from public.consent_records where id = ${c?.id ?? ''}`
    expect(row?.api_key_id).toBeNull()
    const [agent] = await t.admin<{ id: string }[]>`
      select id from public.users where tenant_id = ${A.tenantId} and role = 'agent' limit 1`
    expect(row?.declared_by).toBe(agent?.id)
  })
})

describe('solicitudes de los titulares (consultas y reclamos)', () => {
  let leadId = ''
  let requestId = ''

  beforeAll(async () => {
    leadId = (await newLead(A.client)).id
  })

  it('consulta: vence a los 10 días hábiles y el lead muestra la leyenda', async () => {
    const receivedOn = '2026-11-10'
    const res = await agentA.post<DataRequest>(`/v1/leads/${leadId}/data-requests`, {
      kind: 'query',
      topic: 'access',
      channel: 'email',
      receivedOn,
      notes: 'Pide copia de sus datos por correo',
    })
    expect(res.status).toBe(201)
    expect(res.body.data).toMatchObject({
      leadId,
      kind: 'query',
      topic: 'access',
      origin: 'panel',
      status: 'open',
      receivedOn,
      dueOn: '2026-11-25',
    })
    requestId = res.body.data.id
    const lead = await readerA.get<LeadDetail>(`/v1/leads/${leadId}`)
    expect(lead.body.data.dataRequest).toEqual({
      id: requestId,
      kind: 'query',
      topic: 'access',
      dueOn: '2026-11-25',
    })
    const list = await readerA.get<Paginated<DataRequest>>('/v1/data-requests?status=open')
    expect(list.body.data.items.map((r) => r.id)).toContain(requestId)
  })

  it('validaciones y permisos: fecha futura 400, solo lectura 403, otro tenant 404', async () => {
    const future = await agentA.post(`/v1/leads/${leadId}/data-requests`, {
      kind: 'claim',
      topic: 'rectification',
      channel: 'phone',
      receivedOn: '2999-01-01',
    })
    expect(future.status).toBe(400)
    const body = { kind: 'query', topic: 'access', channel: 'email' }
    expect((await readerA.post(`/v1/leads/${leadId}/data-requests`, body)).status).toBe(403)
    expect(
      (await readerA.post(`/v1/data-requests/${requestId}/close`, { resolution: 'x x x' })).status,
    ).toBe(403)
    const missing = await B.client.post(`/v1/leads/${crypto.randomUUID()}/data-requests`, body)
    const foreign = await B.client.post(`/v1/leads/${leadId}/data-requests`, body)
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(missing.body)
    expect((await B.client.get(`/v1/leads/${leadId}/data-requests`)).status).toBe(404)
    const close = await B.client.post(`/v1/data-requests/${requestId}/close`, {
      resolution: 'xxxx',
    })
    expect(close.status).toBe(404)
    const page = await B.client.get<Paginated<DataRequest>>('/v1/data-requests')
    expect(page.body.data.items.map((r) => r.id)).not.toContain(requestId)
  })

  it('prórroga única (+5 hábiles con motivo) y cierre con la respuesta dada', async () => {
    const ext = await agentA.post<DataRequest>(`/v1/data-requests/${requestId}/extend`, {
      reason: 'Se está reuniendo la información de los asesores',
    })
    expect(ext.status).toBe(200)
    expect(ext.body.data.dueOn).toBe(dataRequestDueOn('query', '2026-11-10', true))
    expect(ext.body.data.extendedAt).not.toBeNull()
    const again = await agentA.post(`/v1/data-requests/${requestId}/extend`, { reason: 'otra vez' })
    expect(again.status).toBe(409)
    const closed = await agentA.post<DataRequest>(`/v1/data-requests/${requestId}/close`, {
      resolution: 'Se le envió la copia de sus datos por correo el 12/11.',
    })
    expect(closed.status).toBe(200)
    expect(closed.body.data).toMatchObject({ status: 'closed', businessDaysLeft: null })
    expect(
      (await agentA.post(`/v1/data-requests/${requestId}/close`, { resolution: 'otra' })).status,
    ).toBe(409)
    const lead = await agentA.get<LeadDetail>(`/v1/leads/${leadId}`)
    expect(lead.body.data.dataRequest).toBeNull()
    const audit = await t.admin<{ action: string }[]>`
      select action from public.audit_log where entity_id = ${requestId} order by created_at`
    expect(audit.map((a) => a.action)).toEqual([
      'data_request.created',
      'data_request.extended',
      'data_request.closed',
    ])
  })

  it('revocatoria registrada en el panel: evidencia y contacto excluido con huella', async () => {
    const lead = await newLead(A.client)
    const res = await agentA.post<DataRequest>(`/v1/leads/${lead.id}/data-requests`, {
      kind: 'claim',
      topic: 'revocation',
      channel: 'phone',
    })
    expect(res.status).toBe(201)
    expect(res.body.data.receivedOn).toBe(bogotaDate(new Date()))
    expect(res.body.data.dueOn).toBe(dataRequestDueOn('claim', res.body.data.receivedOn))
    const consents = await A.client.get<{ items: ConsentRecord[] }>(`/v1/leads/${lead.id}/consents`)
    expect(consents.body.data.items[0]).toMatchObject({
      purpose: 'revocation',
      event: 'revoked',
      channel: 'panel',
    })
    const hash = contactHash(contactHashKeys(t.deps.env)[0] as Buffer, A.tenantId, {
      channel: 'whatsapp',
      id: lead.phone ?? '',
    })
    const [ex] = await t.admin<{ phone: string; source: string; contact_hash: string }[]>`
      select phone, source, contact_hash from public.excluded_contacts
      where tenant_id = ${A.tenantId} and phone = ${lead.phone}`
    expect(ex).toEqual({ phone: lead.phone, source: 'revocation', contact_hash: hash })
  })
})

describe('exportar los datos del titular', () => {
  it('solo admin; JSON completo según el contrato; auditado; otro tenant 404', async () => {
    const lead = await newLead(A.client, { notes: 'Prefiere llamadas en la tarde' })
    await A.client.post(`/v1/leads/${lead.id}/data-requests`, {
      kind: 'query',
      topic: 'access',
      channel: 'whatsapp',
    })
    const res = await A.client.get<LeadExport>(`/v1/leads/${lead.id}/export`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const data = leadExportSchema.parse(res.body.data)
    expect(data.lead).toMatchObject({ id: lead.id, phone: lead.phone, notes: lead.notes })
    expect(data.controller.id).toBe(A.tenantId)
    expect(data.consents.map((c) => c.purpose)).toEqual(['manual_entry'])
    expect(data.dataRequests).toHaveLength(1)

    expect((await agentA.get(`/v1/leads/${lead.id}/export`)).status).toBe(403)
    expect((await readerA.get(`/v1/leads/${lead.id}/export`)).status).toBe(403)
    const foreign = await B.client.get(`/v1/leads/${lead.id}/export`)
    const missing = await B.client.get(`/v1/leads/${crypto.randomUUID()}/export`)
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(missing.body)

    const [audit] = await t.admin<{ diff: Record<string, number> }[]>`
      select diff from public.audit_log where entity_id = ${lead.id} and action = 'lead.exported'`
    expect(audit?.diff).toMatchObject({ conversations: 0, consents: 1 })
    expect(JSON.stringify(audit?.diff)).not.toContain(lead.phone ?? '¬')
  })
})
