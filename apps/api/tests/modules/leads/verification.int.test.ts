import {
  type DashboardStats,
  type LeadDetail,
  type LeadListItem,
  leadDetailSchema,
  type Paginated,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { botCtx, upsertLeadByPhone } from '../../../src/modules/messaging/store'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * (SEC-19): los "Me interesa" del portal entraban SIN verificar (el formulario se
 * retiró; quedan los históricos), no cuentan en las métricas del dashboard y pasan a verificados
 * con una señal real: el cliente escribe por WhatsApp, una cita suya se confirma o un asesor lo
 * valida a mano.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let readerA: Client
let propertyA = ''

/**
 * los formularios del portal se retiraron; sus leads `web` HISTÓRICOS siguen sin verificar
 * hasta una señal real. Se siembran como los dejaba la API (canal WhatsApp, sin verificar).
 */
async function webLead(phone: string, name = 'Cliente Portal') {
  const [row] = await t.admin<{ id: string }[]>`
    insert into public.leads
      (tenant_id, channel, phone, name, name_source, source, verified_at, verified_via)
    values (${A.tenantId}, 'whatsapp', ${`+57${phone}`}, ${name}, 'client', 'web', null, null)
    returning id`
  if (!row) throw new Error('no se creó el lead del portal')
  return row.id
}

async function verification(id: string) {
  const [row] = await t.admin<
    { verified_at: Date | null; verified_via: string | null; verified_by: string | null }[]
  >`select verified_at, verified_via, verified_by from public.leads where id = ${id}`
  return row
}

const stats = async () => {
  const res = await A.client.get<DashboardStats>('/v1/dashboard/stats')
  expect(res.status).toBe(200)
  return { ...res.body.data.leads, recentLeads: res.body.data.recentLeads }
}

const listIds = async (query: string) => {
  const res = await A.client.get<Paginated<LeadListItem>>(`/v1/leads?pageSize=100&${query}`)
  expect(res.status).toBe(200)
  return res.body.data.items.map((l) => l.id)
}

beforeAll(async () => {
  t = await buildIntApp({ BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN })
  A = await registerTenant(t.app, `Verif A ${uniq()}`)
  B = await registerTenant(t.app, `Verif B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent')).client
  readerA = (await addMember(t, A.client, 'read_only')).client
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, price, city, state, images, status)
    values (${A.tenantId}, 'Apto verificación', 'apartment', 'sale', true, 350000000, 'Medellín',
            'Antioquia', '{/media/a/1.jpg}', 'active')
    returning id`
  propertyA = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('lead histórico del portal sin verificar', () => {
  it('nace sin verificar, se distingue en el panel y no infla las métricas', async () => {
    const manual = await agentA.post<LeadDetail>('/v1/leads', {
      dataAuthorization: true,
      phone: '3105550001',
    })
    expect(manual.status).toBe(201)
    expect(manual.body.data).toMatchObject({ verified: true, verifiedVia: 'origin' })
    const before = await stats()

    const id = await webLead('3105550002')
    expect(await verification(id)).toEqual({
      verified_at: null,
      verified_via: null,
      verified_by: null,
    })
    const detail = await A.client.get<LeadDetail>(`/v1/leads/${id}`)
    expect(leadDetailSchema.parse(detail.body.data)).toMatchObject({
      verified: false,
      verifiedAt: null,
      verifiedVia: null,
      source: 'web',
    })
    expect(await listIds('verification=unverified')).toEqual([id])
    expect(await listIds('verification=verified')).not.toContain(id)
    expect(await listIds('')).toContain(id)

    const after = await stats()
    expect(after.total).toBe(before.total)
    expect(after.newLast30d).toBe(before.newLast30d)
    expect(after.uncontacted).toBe(before.uncontacted)
    expect(after.byStatus.new).toBe(before.byStatus.new)
    expect(after.bySource.web).toBe(before.bySource.web)
    expect(after.byWeek.reduce((n, w) => n + w.count, 0)).toBe(
      before.byWeek.reduce((n, w) => n + w.count, 0),
    )
    expect(after.recentLeads.map((l) => l.id)).not.toContain(id)

    // El tablero (conteos del filtro) respeta el mismo filtro.
    const board = await A.client.get<{ columns: { status: string; total: number }[] }>(
      '/v1/leads/board?perColumn=1&verification=unverified',
    )
    expect(board.body.data.columns.find((c) => c.status === 'new')?.total).toBe(1)
  })

  it('escribir por WhatsApp desde ese número lo verifica y empieza a contar', async () => {
    const id = await webLead('3105550003')
    const before = await stats()
    await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      upsertLeadByPhone(tx, A.tenantId, '+573105550003', 'Cliente Portal'),
    )
    expect(await verification(id)).toMatchObject({ verified_via: 'whatsapp_reply' })
    expect((await verification(id))?.verified_at).toBeInstanceOf(Date)
    expect((await stats()).total).toBe(before.total + 1)
    // Ya verificado: otro mensaje no cambia la señal original.
    await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      upsertLeadByPhone(tx, A.tenantId, '+573105550003', null),
    )
    expect(await verification(id)).toMatchObject({ verified_via: 'whatsapp_reply' })
  })

  it('una cita confirmada (o realizada) lo verifica; agendada todavía no', async () => {
    const id = await webLead('3105550004')
    const [appt] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
      values (${A.tenantId}, ${id}, ${propertyA}, now() + interval '3 days', 'scheduled')
      returning id`
    expect((await verification(id))?.verified_at).toBeNull()
    await t.admin`update public.appointments set status = 'confirmed' where id = ${appt?.id ?? ''}`
    expect(await verification(id)).toMatchObject({ verified_via: 'appointment' })
  })

  it('un asesor lo valida a mano (lector 403, otra inmobiliaria 404, idempotente)', async () => {
    const id = await webLead('3105550005')
    expect((await readerA.post(`/v1/leads/${id}/verify`)).status).toBe(403)
    expect((await B.client.post(`/v1/leads/${id}/verify`)).status).toBe(404)
    expect((await verification(id))?.verified_at).toBeNull()

    const res = await agentA.post<LeadDetail>(`/v1/leads/${id}/verify`)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ verified: true, verifiedVia: 'advisor' })
    const row = await verification(id)
    expect(row?.verified_by).not.toBeNull()
    const again = await agentA.post<LeadDetail>(`/v1/leads/${id}/verify`)
    expect(again.status).toBe(200)
    const audits = await t.admin`
      select 1 from public.audit_log where entity_id = ${id} and action = 'lead.verified'`
    expect(audits).toHaveLength(1)
  })
})
