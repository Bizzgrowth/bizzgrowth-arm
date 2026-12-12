import type { AiAlertTarget } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { resetTeamNoticeDedup } from '../../../src/modules/ai-alerts/team'
import { reminderMorning } from '../../support/agenda-time'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Avisos al equipo por los destinos de la inmobiliaria («que
 * la IA escriba al grupo del equipo»). Con un grupo para «Citas», el aviso de una cita va al GRUPO y
 * no al celular del asesor; sin destinos de «Atención», ese aviso sigue yendo al celular de
 * siempre; al marcar «Atención» en el grupo, también va al grupo. Reintentar el evento no repite el
 * aviso. Números e ids ficticios.
 */

const provider = fakeProvider('evolution')
const clock = testClock()
const GROUP = '120363000000000077@g.us'
const NOTIFY_PHONE = '+573009990077'
const LEAD_PHONE = '+573104440077'
let t: TestApp
let admin: Client
let tenantId: string
let leadId: string
let group: AiAlertTarget

const inDays = (d: number, h = 15) => {
  const x = new Date(Date.now() + d * 86_400_000)
  x.setUTCHours(h, 0, 0, 0)
  return x.toISOString()
}
async function flush() {
  clock.set(new Date(Math.max(Date.now() + 1000, reminderMorning().getTime())))
  // Un evento puede generar otro (escalar la cita → escalación creada → su aviso).
  for (let i = 0; i < 3; i++) await dispatchOutbox(t.deps)
}
const toGroup = () => provider.sent.filter((s) => s.kind === 'group' && s.to === GROUP)
const toPhone = () => provider.sent.filter((s) => s.kind !== 'group' && s.to === NOTIFY_PHONE)
/** Avisos internos registrados desde `since`: a quién se mandaron (destino del equipo o el de siempre). */
async function staffLogs(since: Date, relatedType: string, relatedId?: string) {
  const rows = await t.admin<{ recipient_name: string }[]>`
    select recipient_name from public.notification_logs
    where tenant_id = ${tenantId} and related_type = ${relatedType}
      and recipient_type <> 'client' and created_at >= ${since}
      and (${relatedId ?? null}::uuid is null or related_id = ${relatedId ?? null}::uuid)`
  return rows.map((r) => r.recipient_name)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  const reg = await registerTenant(t.app, 'Inmobiliaria Avisos Equipo')
  admin = reg.client
  tenantId = reg.tenantId
  await connectDefaultChannel(t, tenantId)
  // Hoy el aviso iría a este celular (el «celular para avisos» de la inmobiliaria).
  await t.admin`update public.tenants set settings = jsonb_set(settings, '{notifications,notify_phone}', ${JSON.stringify(NOTIFY_PHONE)}::jsonb)
    where id = ${tenantId}`
  leadId = (
    await admin.post<{ id: string }>('/v1/leads', {
      dataAuthorization: true,
      phone: LEAD_PHONE,
      name: 'Marta',
    })
  ).body.data.id
  // Su chat en la Bandeja (el aviso trae el enlace).
  await t.admin`insert into public.conversations (tenant_id, lead_id) values (${tenantId}, ${leadId})`
  const res = await admin.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
    kind: 'group',
    value: GROUP,
    label: 'Equipo Horizonte',
    topics: ['appointments'],
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  group = res.body.data
})

beforeEach(() => {
  provider.clear()
  resetTeamNoticeDedup()
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('avisos al equipo por sus destinos ', () => {
  let appointmentId = ''

  it('cita nueva: el aviso va al grupo de «Citas», no al celular de siempre', async () => {
    const appt = await admin.post<{ id: string }>('/v1/appointments', {
      leadId,
      scheduledAt: inDays(3),
    })
    expect(appt.status).toBe(201)
    appointmentId = appt.body.data.id
    await flush()
    expect(toGroup()).toHaveLength(1)
    expect(toGroup()[0]?.text).toMatch(/Marta/)
    // Formato del equipo: quién la agendó, la ficha pública y el chat en la Bandeja.
    expect(toGroup()[0]?.text).toContain('🤖 *Agendada por:* el equipo')
    expect(toGroup()[0]?.text).toMatch(/\/bandeja\?c=[0-9a-f-]{36}/)
    expect(toPhone()).toEqual([])
    const logs = await t.admin<{ recipient_name: string; status: string }[]>`
      select recipient_name, status from public.notification_logs
      where tenant_id = ${tenantId} and related_id = ${appointmentId} and recipient_type <> 'client'`
    expect(logs).toEqual([
      { recipient_name: 'Equipo Horizonte (destino del equipo)', status: 'sent' },
    ])
  })

  it('reintentar el evento no repite el aviso al grupo', async () => {
    await t.admin`update public.outbox_events set processed_at = null, available_at = now() - interval '1 minute'
      where tenant_id = ${tenantId} and type = 'appointment.created'`
    await flush()
    expect(toGroup()).toEqual([])
  })

  it('sin destinos de «Atención», la escalación sigue su camino de siempre; al marcarla, al grupo', async () => {
    const since = new Date(Date.now() - 1000)
    const esc = await admin.post(`/v1/appointments/${appointmentId}/escalate`, {
      reason: 'El cliente pide hablar con una persona',
    })
    expect(esc.status).toBe(200)
    await flush()
    expect(toGroup()).toEqual([])
    // Al asesor o al administrador, como antes (aquí, por correo: no tienen celular).
    const before = await staffLogs(since, 'escalation')
    expect(before.length).toBeGreaterThan(0)
    expect(before.some((n) => n.includes('destino del equipo'))).toBe(false)

    provider.clear()
    const upd = await admin.patch<AiAlertTarget>(`/v1/tenant/ai-alerts/targets/${group.id}`, {
      topics: ['attention', 'appointments'],
    })
    // Se guardan en el orden de siempre (citas, atención, fallas).
    expect(upd.body.data.topics).toEqual(['appointments', 'attention'])
    const other = await admin.post<{ id: string }>('/v1/appointments', {
      leadId,
      scheduledAt: inDays(5),
    })
    await admin.post(`/v1/appointments/${other.body.data.id}/escalate`, {
      reason: 'Quiere negociar el precio',
    })
    await flush()
    expect(toGroup().some((s) => /negociar el precio/.test(s.text ?? ''))).toBe(true)
    expect(toPhone()).toEqual([])
  })

  it('el destino apagado no recibe: el aviso vuelve a su camino de siempre', async () => {
    const since = new Date(Date.now() - 1000)
    await admin.patch(`/v1/tenant/ai-alerts/targets/${group.id}`, { enabled: false })
    // Otro cliente (el primero ya tiene citas activas).
    const other = await admin.post<{ id: string }>('/v1/leads', {
      dataAuthorization: true,
      phone: '+573104440078',
      name: 'Rocío',
    })
    const appt = await admin.post<{ id: string }>('/v1/appointments', {
      leadId: other.body.data.id,
      scheduledAt: inDays(6),
    })
    expect(appt.status).toBe(201)
    await flush()
    expect(toGroup()).toEqual([])
    const after = await staffLogs(since, 'appointment', appt.body.data.id)
    expect(after.length).toBeGreaterThan(0)
    expect(after.some((n) => n.includes('destino del equipo'))).toBe(false)
  })
})
