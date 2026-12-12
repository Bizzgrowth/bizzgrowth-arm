import {
  CONSENT_TEXTS,
  type ConsentRecord,
  consentRecordSchema,
  LEGAL_DOCUMENTS,
  type Paginated,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { consentTextSha256 } from '../../../src/modules/consents/record'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'
import { addMember, MEMBER_PASSWORD } from '../users/team.test-helper'

/*
 * evidencia de cada autorización de datos (Ley 1581). Portal (histórica desde los
 * formularios se retiraron), "Publica con nosotros" (plataforma, sin tenant) y activación de la
 * cuenta del panel guardan
 * versión + SHA-256 del texto, documento y versión, fecha, IP, navegador, canal y referencia.
 * La inmobiliaria la consulta por lead (IP oculta a solo lectura) y en conjunto (solo admin);
 * nadie la modifica ni la borra.
 */

const MARK = `consent-${uniq()}`
let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let propertyA = ''

const UA = 'Mozilla/5.0 (prueba)'

/**
 * los formularios del portal se retiraron; su evidencia HISTÓRICA (`portal_interest` /
 * `portal_visit`) sigue en la base y se consulta igual. Se siembra como la habría dejado la API.
 */
async function historicPortalConsent(
  leadId: string,
  purpose: 'portal_interest' | 'portal_visit',
  ip: string,
) {
  await t.admin`
    insert into public.consent_records
      (tenant_id, subject_type, subject_id, purpose, channel, consent_version, text_sha256,
       document, document_version, property_id, ip, user_agent)
    values (${A.tenantId}, 'lead', ${leadId}, ${purpose}, 'web', ${CONSENT_TEXTS[purpose].version},
            ${consentTextSha256(purpose)}, 'privacy', ${LEGAL_DOCUMENTS.privacy.version},
            ${propertyA}, ${ip}, ${UA})`
}

const leadOf = async (phone: string) => {
  const [l] = await t.admin<{ id: string }[]>`
    select id from public.leads where tenant_id = ${A.tenantId} and phone = ${phone}`
  return l?.id ?? ''
}

beforeAll(async () => {
  t = await buildIntApp({ RATE_LIMIT_ENABLED: 'true' }, { constants: { RATE_LIMIT_MAX: 1000 } })
  A = await registerTenant(t.app, `Consent A ${uniq()}`)
  B = await registerTenant(t.app, `Consent B ${uniq()}`)
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, price, city, state, status)
    values (${A.tenantId}, ${`${MARK} Apto`}, 'apartment', 'sale', true, 300000000, 'Medellín',
            'Antioquia', 'active')
    returning id`
  propertyA = p?.id ?? ''
})

afterAll(async () => {
  await t.su`delete from public.partner_requests where email like ${`%@${TEST_DOMAIN}`}`
  await cleanupTestData(t.admin)
  await t.close()
})

describe('evidencia de autorizaciones ', () => {
  it('La evidencia histórica del portal conserva texto, versión, fecha, IP, navegador e inmueble', async () => {
    const phone = '+573009998811'
    const [lead] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name, source)
      values (${A.tenantId}, ${phone}, 'Titular Uno', 'web') returning id`
    await historicPortalConsent(lead?.id ?? '', 'portal_interest', '203.0.113.77')
    await historicPortalConsent(lead?.id ?? '', 'portal_visit', '203.0.113.78')
    const leadId = await leadOf(phone)
    const rows = await t.admin<Record<string, unknown>[]>`
      select purpose, channel, consent_version, text_sha256, document, document_version,
             property_id, host(ip) as ip, user_agent, tenant_id, subject_type
        from public.consent_records where subject_id = ${leadId} order by created_at, purpose`
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      purpose: 'portal_interest',
      channel: 'web',
      consent_version: CONSENT_TEXTS.portal_interest.version,
      text_sha256: consentTextSha256('portal_interest'),
      document: 'privacy',
      document_version: LEGAL_DOCUMENTS.privacy.version,
      property_id: propertyA,
      ip: '203.0.113.77',
      user_agent: UA,
      tenant_id: A.tenantId,
      subject_type: 'lead',
    })
    expect(rows[1]).toMatchObject({ purpose: 'portal_visit', ip: '203.0.113.78' })
  })

  it('"Publica con nosotros": evidencia ante la plataforma (sin tenant, invisible para app_user)', async () => {
    const email = `consent-${uniq()}@${TEST_DOMAIN}`
    const res = await t.app.request('/public/portal/partner-requests', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.9',
        origin: ORIGIN,
      },
      body: JSON.stringify({
        companyName: `Inmobiliaria ${MARK}`,
        contactName: 'Laura',
        email,
        phone: '+57 300 555 0177',
        cities: 'Medellín',
        propertyRange: '1-20',
        consent: true,
        consentVersion: 'publica-solicitud/3',
      }),
    })
    expect(res.status).toBe(202)
    const [row] = await t.admin<Record<string, unknown>[]>`
      select c.tenant_id, c.subject_type, c.purpose, c.consent_version, host(c.ip) as ip
        from public.consent_records c join public.partner_requests r on r.id = c.subject_id
       where r.email = ${email}`
    expect(row).toMatchObject({
      tenant_id: null,
      subject_type: 'partner_request',
      purpose: 'partner_request',
      consent_version: 'publica-solicitud/3',
      ip: '198.51.100.9',
    })
  })

  it('consulta por lead: admin ve IP; solo lectura sin IP ni navegador; lead ajeno → 404', async () => {
    const leadId = await leadOf('+573009998811')
    const admin = await A.client.get<{ items: ConsentRecord[] }>(`/v1/leads/${leadId}/consents`)
    expect(admin.status).toBe(200)
    expect(admin.body.data.items).toHaveLength(2)
    for (const r of admin.body.data.items) consentRecordSchema.parse(r)
    expect(admin.body.data.items.map((r) => r.ip).sort()).toEqual(['203.0.113.77', '203.0.113.78'])

    const reader = await addMember(t, A.client, 'read_only', 'Lector Consent')
    const ro = await reader.client.get<{ items: ConsentRecord[] }>(`/v1/leads/${leadId}/consents`)
    expect(ro.status).toBe(200)
    expect(ro.body.data.items).toHaveLength(2)
    for (const r of ro.body.data.items) {
      expect(r.ip).toBeNull()
      expect(r.userAgent).toBeNull()
      expect(r.textSha256).toMatch(/^[0-9a-f]{64}$/)
    }

    const other = await B.client.get(`/v1/leads/${leadId}/consents`)
    expect(other.status).toBe(404)
    const missing = await A.client.get(`/v1/leads/${crypto.randomUUID()}/consents`)
    expect(missing.status).toBe(404)
    expect(other.body).toEqual(missing.body)
  })

  it('listado completo solo para admin y solo de su inmobiliaria', async () => {
    const all = await A.client.get<Paginated<ConsentRecord>>('/v1/consents?pageSize=50')
    expect(all.status).toBe(200)
    expect(all.body.data.items.length).toBeGreaterThanOrEqual(2)
    const purposes = new Set(all.body.data.items.map((r) => r.purpose))
    expect(purposes.has('partner_request')).toBe(false)
    const filtered = await A.client.get<Paginated<ConsentRecord>>(
      '/v1/consents?purpose=portal_visit',
    )
    expect(filtered.body.data.items.every((r) => r.purpose === 'portal_visit')).toBe(true)
    expect((await B.client.get<Paginated<ConsentRecord>>('/v1/consents')).body.data.total).toBe(0)
    const agent = await addMember(t, A.client, 'agent', 'Agente Consent')
    expect((await agent.client.get('/v1/consents')).status).toBe(404)
  })

  it('activar la cuenta desde la invitación con la casilla deja la evidencia del usuario', async () => {
    const email = `invitado-${uniq()}@${TEST_DOMAIN}`
    const inv = await A.client.post<{ user: { id: string } }>('/v1/users/invite', {
      email,
      fullName: 'Invitado Consent',
      role: 'agent',
    })
    expect(inv.status).toBe(201)
    const reset = await new Client(t.app).call('POST', '/auth/reset-password', {
      json: {
        token: tokenFromOutbox(t.outbox, email),
        newPassword: MEMBER_PASSWORD,
        acceptLegal: true,
      },
      headers: { 'user-agent': UA },
    })
    expect(reset.status).toBe(200)
    const rows = await t.admin<Record<string, unknown>[]>`
      select tenant_id, purpose, consent_version, document, user_agent
        from public.consent_records where subject_type = 'user' and subject_id = ${inv.body.data.user.id}`
    expect(rows).toEqual([
      {
        tenant_id: A.tenantId,
        purpose: 'panel_account',
        consent_version: CONSENT_TEXTS.panel_account.version,
        document: 'terms',
        user_agent: UA,
      },
    ])
  })

  it('un restablecimiento normal (sin casilla) no registra aceptación', async () => {
    const member = await addMember(t, A.client, 'agent', 'Sin Casilla')
    const [n] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.consent_records
       where subject_type = 'user' and subject_id = ${member.id}`
    expect(n?.n).toBe(0)
  })

  it('solo inserción: ni app_user ni app_admin la modifican o borran', async () => {
    const [row] = await t.admin<{ id: string }[]>`
      select id from public.consent_records where tenant_id = ${A.tenantId} limit 1`
    const id = row?.id ?? ''
    await expect(
      t.admin`update public.consent_records set ip = null where id = ${id}`,
    ).rejects.toThrow()
    await expect(t.admin`delete from public.consent_records where id = ${id}`).rejects.toThrow()
    await expect(
      t.su`update public.consent_records set ip = null where id = ${id}`,
    ).rejects.toThrow(/solo inserción/)
    await expect(t.su`delete from public.consent_records where id = ${id}`).rejects.toThrow(
      /solo inserción/,
    )
  })
})
