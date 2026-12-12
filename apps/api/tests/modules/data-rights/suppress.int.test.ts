import { randomUUID } from 'node:crypto'
import type {
  ConsentRecord,
  ExcludedContact,
  LeadDetail,
  LeadSuppressResult,
  Paginated,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { outboxHandlers } from '../../../src/jobs/outbox'
import { contactHash, contactHashKeys } from '../../../src/modules/data-rights/contact-hash'
import { isExcluded } from '../../../src/modules/messaging/pipeline/inbound-media'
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
 * SUPRIMIR los datos de un titular (solo admin, confirmación escrita). Se borran el lead,
 * sus conversaciones, mensajes, citas, escalaciones, archivos y trazas; se conserva solo la
 * prueba de sus autorizaciones (sin IP ni navegador), la de la supresión, sus solicitudes (sin
 * notas), la huella del contacto en excluidos y la auditoría (sin datos personales).
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
const PHONE = `+5730088${String(Date.now()).slice(-5)}`
let leadId = ''
let fileKey = ''
let requestId = ''

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Supresión A ${uniq()}`)
  B = await registerTenant(t.app, `Supresión B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent')).client
  const lead = await A.client.post<LeadDetail>('/v1/leads', {
    phone: PHONE,
    name: 'Titular Por Suprimir',
    email: 'titular@correo.test',
    notes: 'Vive en Laureles, tiene dos hijos',
    dataAuthorization: true,
  })
  leadId = lead.body.data.id
  const tenantId = A.tenantId
  // Autorización del portal con IP y navegador (dato personal que se anonimiza).
  await t.admin`
    insert into public.consent_records
      (tenant_id, subject_type, subject_id, purpose, channel, consent_version, text_sha256,
       document, document_version, ip, user_agent)
    values (${tenantId}, 'lead', ${leadId}, 'portal_interest', 'web', 'portal-contacto/1',
            ${'a'.repeat(64)}, 'privacy', '2.0', '203.0.113.9', 'Navegador de prueba')`
  const stored = await t.deps.storage.put(
    `${tenantId}/whatsapp/${randomUUID()}.jpg`,
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
    'image/jpeg',
  )
  fileKey = t.deps.storage.keyFromUrl(stored.url) ?? ''
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${tenantId}, ${leadId})
    returning id`
  await t.admin`
    insert into public.messages (tenant_id, conversation_id, role, content, media_url, media_type)
    values (${tenantId}, ${conv?.id ?? ''}, 'user', 'Mi cédula es 123', ${stored.url}, 'image'),
           (${tenantId}, ${conv?.id ?? ''}, 'assistant', 'Gracias', null, null)`
  await t.admin`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, notes)
    values (${tenantId}, ${leadId}, now() + interval '2 days', 'Llevar a la esposa')`
  const [esc] = await t.admin<{ id: string }[]>`
    insert into public.escalations (tenant_id, lead_id, reason, reason_detail)
    values (${tenantId}, ${leadId}, 'complaint', 'Se queja del asesor') returning id`
  await t.admin`
    insert into public.escalation_attachments (tenant_id, escalation_id, file_url)
    values (${tenantId}, ${esc?.id ?? ''}, ${stored.url})`
  await t.admin`
    insert into public.monitor_process_logs (tenant_id, phone, step, status)
    values (${tenantId}, ${PHONE}, 'received', 'ok')`
  await t.admin`
    insert into public.pending_messages
      (tenant_id, lead_id, phone, phone_raw, instance, role, content, failure_type)
    values (${tenantId}, ${leadId}, ${PHONE}, ${PHONE.slice(1)}, 'x', 'user', 'hola', 'both')`
  await t.admin`
    insert into public.notification_logs (tenant_id, channel, recipient_phone, recipient_type)
    values (${tenantId}, 'email', ${PHONE}, 'client')`
  const req = await A.client.post<{ id: string }>(`/v1/leads/${leadId}/data-requests`, {
    kind: 'claim',
    topic: 'suppression',
    channel: 'email',
    notes: 'Escribió a datos@ pidiendo borrar todo',
  })
  requestId = req.body.data.id
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('suprimir los datos de un titular', () => {
  it('solo admin, con confirmación escrita; otro tenant → el mismo 404', async () => {
    const ok = { confirmation: 'SUPRIMIR' }
    expect((await agentA.post(`/v1/leads/${leadId}/suppress`, ok)).status).toBe(403)
    const unconfirmed = await A.client.post(`/v1/leads/${leadId}/suppress`, {
      confirmation: 'suprimir',
    })
    expect(unconfirmed.status).toBe(400)
    const foreign = await B.client.post(`/v1/leads/${leadId}/suppress`, ok)
    const missing = await B.client.post(`/v1/leads/${randomUUID()}/suppress`, ok)
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(missing.body)
    expect((await A.client.get(`/v1/leads/${leadId}`)).status).toBe(200)
  })

  it('borra el lead y todo lo suyo; deja la prueba sin datos personales', async () => {
    const res = await A.client.post<LeadSuppressResult>(`/v1/leads/${leadId}/suppress`, {
      confirmation: 'SUPRIMIR',
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({
      leadId,
      suppressed: true,
      removed: {
        conversations: 1,
        messages: 2,
        appointments: 1,
        escalations: 1,
        files: 1,
        traces: 3,
      },
      excludedIdentities: 1,
    })
    expect((await A.client.get(`/v1/leads/${leadId}`)).status).toBe(404)
    const tenantId = A.tenantId
    const [left] = await t.admin<Record<string, number>[]>`
      select
        (select count(*)::int from public.leads where id = ${leadId}) as leads,
        (select count(*)::int from public.messages where tenant_id = ${tenantId}) as messages,
        (select count(*)::int from public.appointments where tenant_id = ${tenantId}) as appts,
        (select count(*)::int from public.escalations where tenant_id = ${tenantId}) as escs,
        (select count(*)::int from public.escalation_attachments where tenant_id = ${tenantId}) as att,
        (select count(*)::int from public.monitor_process_logs where phone = ${PHONE}) as logs,
        (select count(*)::int from public.pending_messages where phone = ${PHONE}) as pending,
        (select count(*)::int from public.notification_logs where recipient_phone = ${PHONE}) as notif`
    expect(left).toEqual({
      leads: 0,
      messages: 0,
      appts: 0,
      escs: 0,
      att: 0,
      logs: 0,
      pending: 0,
      notif: 0,
    })

    // Prueba de las autorizaciones: se conserva, sin IP ni navegador, más la de la supresión.
    const consents = await t.admin<Record<string, unknown>[]>`
      select purpose, ip, user_agent from public.consent_records
      where subject_type = 'lead' and subject_id = ${leadId} order by created_at`
    expect(consents).toEqual([
      { purpose: 'manual_entry', ip: null, user_agent: null },
      { purpose: 'portal_interest', ip: null, user_agent: null },
      { purpose: 'data_suppression', ip: null, user_agent: null },
    ])
    // Solicitud: queda como prueba del trámite, cerrada y sin notas ni lead.
    const [req] = await t.admin<Record<string, unknown>[]>`
      select lead_id, subject_ref, status, notes from public.data_subject_requests
      where id = ${requestId}`
    expect(req).toEqual({ lead_id: null, subject_ref: leadId, status: 'closed', notes: null })
    // Contacto: solo la huella (sin teléfono ni nombre).
    const hash = contactHash(contactHashKeys(t.deps.env)[0] as Buffer, tenantId, {
      channel: 'whatsapp',
      id: PHONE,
    })
    const ex = await t.admin<Record<string, unknown>[]>`
      select phone, name, source from public.excluded_contacts
      where tenant_id = ${tenantId} and contact_hash = ${hash}`
    expect(ex).toEqual([{ phone: null, name: null, source: 'suppression' }])
    // Auditoría: quién suprimió y cuánto, sin el teléfono ni el nombre.
    const [audit] = await t.admin<{ diff: unknown; actor_user_id: string }[]>`
      select diff, actor_user_id from public.audit_log
      where entity_id = ${leadId} and action = 'lead.suppressed'`
    expect(audit?.actor_user_id).toBe(A.userId)
    expect(JSON.stringify(audit?.diff)).not.toMatch(/Titular|titular@|\+57300/)
  })

  it('los archivos se borran por el outbox (lead.suppressed, idempotente)', async () => {
    const [ev] = await t.admin<{ payload: { leadId: string; files: string[] } }[]>`
      select payload from public.outbox_events
      where tenant_id = ${A.tenantId} and type = 'lead.suppressed'`
    expect(ev?.payload).toEqual({ leadId, files: [fileKey] })
    expect(await t.deps.storage.stat(fileKey)).not.toBeNull()
    const handler = outboxHandlers['lead.suppressed']
    await handler(t.deps, A.tenantId, ev?.payload ?? { leadId, files: [] })
    expect(await t.deps.storage.stat(fileKey)).toBeNull()
    await handler(t.deps, A.tenantId, ev?.payload ?? { leadId, files: [] })
  })

  it('el asistente ya no le escribe; el equipo lo encuentra escribiendo el número completo', async () => {
    expect(await isExcluded(t.deps, A.tenantId, PHONE)).toBe('excluded')
    expect(await isExcluded(t.deps, B.tenantId, PHONE)).toBeNull()
    const found = await A.client.get<Paginated<ExcludedContact>>(
      `/v1/excluded-contacts?search=${encodeURIComponent(PHONE.slice(3))}`,
    )
    expect(found.body.data.items).toHaveLength(1)
    expect(found.body.data.items[0]).toMatchObject({ phone: null, source: 'suppression' })
    // Volver a registrarlo a mano es posible (otro lead, nueva autorización declarada).
    const again = await A.client.post<LeadDetail>('/v1/leads', {
      phone: PHONE,
      dataAuthorization: true,
    })
    expect(again.status).toBe(201)
    const consents = await A.client.get<{ items: ConsentRecord[] }>(
      `/v1/leads/${again.body.data.id}/consents`,
    )
    expect(consents.body.data.items.map((c) => c.purpose)).toEqual(['manual_entry'])
  })
})
