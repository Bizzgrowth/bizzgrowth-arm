import type { ConsentRecord, DataRequest, LeadDetail, LeadExport } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * la fusión de leads no pierde nada de lo que cuelga del fusionado: sugerencias de cierre
 * del asistente (una sola pendiente), autorizaciones (evidencia inmutable, visible desde el
 * principal por el alias), solicitudes de los titulares y escalaciones abiertas duplicadas
 * (la consulta de disponibilidad no se mueve: el rol de la app no la puede modificar y la fila
 * sigue, solo sin enlace al lead). Con 2 inmobiliarias: nada se cruza.
 */

type Tenant = Awaited<ReturnType<typeof registerTenant>>
let t: IntApp
let A: Tenant
let B: Tenant
let n = 0
const HASH = 'b'.repeat(64)

/** Lead con conversación y un mensaje del cliente (evidencia de la sugerencia). */
async function lead(tenantId: string, values: Record<string, unknown> = {}) {
  const [l] = await t.admin<{ id: string }[]>`insert into public.leads ${t.admin({
    tenant_id: tenantId,
    phone: `+57301${String(2_000_000 + n++)}`,
    name: `Titular ${uniq()}`,
    ...values,
  })} returning id`
  const leadId = l?.id ?? ''
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${tenantId}, ${leadId}) returning id`
  const [m] = await t.admin<{ id: string }[]>`
    insert into public.messages (tenant_id, conversation_id, role, content)
    values (${tenantId}, ${c?.id ?? ''}, 'user', 'Ya firmamos, gracias') returning id`
  return { leadId, conversationId: c?.id ?? '', messageId: m?.id ?? '' }
}

async function suggestion(
  tenantId: string,
  l: Awaited<ReturnType<typeof lead>>,
  evidenceAt: string,
  status: 'pending' | 'dismissed' = 'pending',
) {
  const [s] = await t.admin<{ id: string }[]>`
    insert into public.lead_close_suggestions (tenant_id, lead_id, suggested_status, reason,
      conversation_id, evidence_message_id, evidence_text, evidence_at, status, resolved_at)
    values (${tenantId}, ${l.leadId}, 'won', 'Dice que firmó', ${l.conversationId}, ${l.messageId},
      'Ya firmamos, gracias', ${evidenceAt}, ${status},
      ${status === 'pending' ? null : new Date().toISOString()}) returning id`
  return s?.id ?? ''
}

async function consent(tenantId: string, leadId: string) {
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.consent_records (tenant_id, subject_type, subject_id, purpose, channel,
      consent_version, text_sha256, document, document_version, ip, user_agent, created_at)
    values (${tenantId}, 'lead', ${leadId}, 'portal_interest', 'web', 'portal-contacto/1', ${HASH},
      'privacy', '2.0', '203.0.113.7', 'Navegador', '2026-10-01T12:00:00Z') returning id`
  return c?.id ?? ''
}

async function dataRequest(tenantId: string, leadId: string) {
  const [r] = await t.admin<{ id: string }[]>`
    insert into public.data_subject_requests (tenant_id, lead_id, subject_ref, kind, topic, channel,
      received_on, due_on)
    values (${tenantId}, ${leadId}, ${leadId}, 'query', 'access', 'whatsapp', '2026-11-20',
      '2026-12-04') returning id`
  return r?.id ?? ''
}

async function escalation(tenantId: string, leadId: string) {
  const [e] = await t.admin<{ id: string }[]>`
    insert into public.escalations (tenant_id, lead_id, ticket_number, reason, priority, status, origin)
    values (${tenantId}, ${leadId}, ${`ESC-${uniq()}`}, 'user_request', 'normal', 'open', 'automatic')
    returning id`
  return e?.id ?? ''
}

let principal: Awaited<ReturnType<typeof lead>>
let merged: Awaited<ReturnType<typeof lead>>
let other: Awaited<ReturnType<typeof lead>>
const ids = {
  oldPending: '',
  newPending: '',
  resolved: '',
  consent: '',
  request: '',
  keptEsc: '',
  dupEsc: '',
  otherConsent: '',
  otherRequest: '',
  otherPending: '',
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app)
  B = await registerTenant(t.app)
  principal = await lead(A.tenantId)
  merged = await lead(A.tenantId, { channel: 'instagram', channel_user_id: `ig-${uniq()}` })
  // Las dos sugieren "ganado" (equivalentes): queda la de evidencia más reciente (la del fusionado).
  ids.oldPending = await suggestion(A.tenantId, principal, '2026-11-01T10:00:00Z')
  ids.newPending = await suggestion(A.tenantId, merged, '2026-11-02T10:00:00Z')
  ids.resolved = await suggestion(A.tenantId, merged, '2026-10-20T10:00:00Z', 'dismissed')
  ids.consent = await consent(A.tenantId, merged.leadId)
  ids.request = await dataRequest(A.tenantId, merged.leadId)
  ids.keptEsc = await escalation(A.tenantId, principal.leadId)
  ids.dupEsc = await escalation(A.tenantId, merged.leadId)
  // Consulta de disponibilidad del fusionado: la fusión no falla por ella (no se mueve).
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${A.tenantId}, 'Casa', 'house', 'sale', 900000000, 'Medellín', 'Antioquia') returning id`
  await t.admin`insert into public.availability_inquiries (tenant_id, property_id, lead_id, inquiry_date)
    values (${A.tenantId}, ${p?.id ?? ''}, ${merged.leadId}, '2026-11-21')`
  // Inmobiliaria B: lo suyo no debe moverse ni verse.
  other = await lead(B.tenantId)
  ids.otherPending = await suggestion(B.tenantId, other, '2026-11-03T10:00:00Z')
  ids.otherConsent = await consent(B.tenantId, other.leadId)
  ids.otherRequest = await dataRequest(B.tenantId, other.leadId)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('fusión sin pérdidas ', () => {
  it('entre inmobiliarias distintas es imposible (mismo 404) y no toca nada', async () => {
    const ab = await A.client.post(`/v1/leads/${principal.leadId}/merge`, {
      sourceLeadId: other.leadId,
      confirm: true,
    })
    expect(ab.status).toBe(404)
    const ba = await B.client.post(`/v1/leads/${other.leadId}/merge`, {
      sourceLeadId: merged.leadId,
      confirm: true,
    })
    expect(ba.status).toBe(404)
    const rows = await t.admin`select id from public.leads
      where id in (${principal.leadId}, ${merged.leadId}, ${other.leadId})`
    expect(rows).toHaveLength(3)
  })

  it('mueve sugerencias, solicitudes y escalaciones; la evidencia queda intacta', async () => {
    const [before] = await t.admin`select * from public.consent_records where id = ${ids.consent}`
    const r = await A.client.post(`/v1/leads/${principal.leadId}/merge`, {
      sourceLeadId: merged.leadId,
      confirm: true,
    })
    expect(r.status).toBe(200)

    // Sugerencias: una sola pendiente (la más reciente, movida); la otra descartada; historial movido.
    const sugs = await t.admin<{ id: string; status: string; resolved_by: string | null }[]>`
      select id, status, resolved_by from public.lead_close_suggestions
      where lead_id = ${principal.leadId} order by evidence_at`
    expect(sugs.map((s) => [s.id, s.status])).toEqual([
      [ids.resolved, 'dismissed'],
      [ids.oldPending, 'dismissed'],
      [ids.newPending, 'pending'],
    ])
    expect(sugs.find((s) => s.id === ids.oldPending)?.resolved_by).toBe(A.userId)
    const detail = await A.client.get<LeadDetail>(`/v1/leads/${principal.leadId}`)
    expect(detail.body.data.closeSuggestion?.id).toBe(ids.newPending)

    // Autorización: visible desde el principal, sin cambiar ni un campo de la evidencia.
    const [after] = await t.admin`select * from public.consent_records where id = ${ids.consent}`
    expect(after).toEqual(before)
    const consents = await A.client.get<{ items: ConsentRecord[] }>(
      `/v1/leads/${principal.leadId}/consents`,
    )
    expect(consents.status).toBe(200)
    expect(consents.body.data.items).toEqual([
      expect.objectContaining({
        id: ids.consent,
        subjectId: merged.leadId,
        textSha256: HASH,
        consentVersion: 'portal-contacto/1',
        createdAt: '2026-10-01T12:00:00.000Z',
      }),
    ])

    // Solicitud del titular: reasignada al principal (subject_ref conserva el id original).
    const reqs = await A.client.get<{ items: DataRequest[] }>(
      `/v1/leads/${principal.leadId}/data-requests`,
    )
    expect(reqs.body.data.items.map((x) => x.id)).toEqual([ids.request])
    const [req] = await t.admin<{ subject_ref: string }[]>`
      select subject_ref from public.data_subject_requests where id = ${ids.request}`
    expect(req?.subject_ref).toBe(merged.leadId)

    // La exportación del principal incluye autorización y solicitud del fusionado.
    const exp = await A.client.get<LeadExport>(`/v1/leads/${principal.leadId}/export`)
    expect(exp.status).toBe(200)
    expect(JSON.stringify(exp.body.data)).toContain(ids.consent)
    expect(JSON.stringify(exp.body.data)).toContain(ids.request)

    // La consulta de disponibilidad sigue (sin enlace al lead: `set null`).
    expect(
      await t.admin`select id from public.availability_inquiries
        where tenant_id = ${A.tenantId} and lead_id is null`,
    ).toHaveLength(1)
    // Escalaciones: la abierta duplicada (mismo motivo) se cierra con nota y queda en su historial.
    const escs = await t.admin<
      {
        id: string
        status: string
        resolution_notes: string | null
        history: { action: string }[]
      }[]
    >`select id, status, resolution_notes, history from public.escalations
      where lead_id = ${principal.leadId}`
    expect(escs.find((e) => e.id === ids.keptEsc)?.status).toBe('open')
    const dup = escs.find((e) => e.id === ids.dupEsc)
    expect(dup?.status).toBe('closed')
    expect(dup?.resolution_notes).toContain('Duplicada al unir clientes')
    expect(dup?.history.at(-1)?.action).toBe('deduplicated')

    // Trazabilidad en la auditoría de la fusión.
    const [log] = await t.admin<{ diff: { relinked: Record<string, unknown> } }[]>`
      select diff from public.audit_log where tenant_id = ${A.tenantId} and action = 'lead.merged'`
    expect(log?.diff.relinked).toMatchObject({
      consents: [ids.consent],
      dataRequests: [ids.request],
      closeSuggestionsMoved: 2,
      closeSuggestionsDismissed: [ids.oldPending],
      escalationsDeduplicated: [ids.dupEsc],
    })
  })

  it('la otra inmobiliaria no ve nada del principal y lo suyo sigue igual', async () => {
    expect((await B.client.get(`/v1/leads/${principal.leadId}/consents`)).status).toBe(404)
    expect((await B.client.get(`/v1/leads/${principal.leadId}/data-requests`)).status).toBe(404)
    const mine = await B.client.get<{ items: ConsentRecord[] }>(
      `/v1/leads/${other.leadId}/consents`,
    )
    expect(mine.body.data.items.map((c) => c.id)).toEqual([ids.otherConsent])
    const [s] = await t.admin<{ lead_id: string; status: string }[]>`
      select lead_id, status from public.lead_close_suggestions where id = ${ids.otherPending}`
    expect(s).toEqual({ lead_id: other.leadId, status: 'pending' })
    const [q] = await t.admin<{ lead_id: string }[]>`
      select lead_id from public.data_subject_requests where id = ${ids.otherRequest}`
    expect(q?.lead_id).toBe(other.leadId)
  })

  it('si el principal ya está cerrado, la pendiente del fusionado llega descartada', async () => {
    const won = await lead(A.tenantId, { status: 'won' })
    const src = await lead(A.tenantId, { channel: 'messenger', channel_user_id: `ms-${uniq()}` })
    const pending = await suggestion(A.tenantId, src, '2026-11-05T10:00:00Z')
    const r = await A.client.post(`/v1/leads/${won.leadId}/merge`, {
      sourceLeadId: src.leadId,
      confirm: true,
    })
    expect(r.status).toBe(200)
    const [s] = await t.admin<{ lead_id: string; status: string }[]>`
      select lead_id, status from public.lead_close_suggestions where id = ${pending}`
    expect(s).toEqual({ lead_id: won.leadId, status: 'dismissed' })
  })

  it('al suprimir al principal se anonimiza también la autorización del fusionado', async () => {
    const r = await A.client.post(`/v1/leads/${principal.leadId}/suppress`, {
      confirmation: 'SUPRIMIR',
    })
    expect(r.status).toBe(200)
    const [c] = await t.admin<
      { ip: string | null; user_agent: string | null; text_sha256: string }[]
    >`
      select ip, user_agent, text_sha256 from public.consent_records where id = ${ids.consent}`
    expect(c).toEqual({ ip: null, user_agent: null, text_sha256: HASH })
  })
})
