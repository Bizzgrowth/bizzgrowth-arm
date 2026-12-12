import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { loadTurnMemory } from '../../../src/modules/messaging/memory'
import { botCtx } from '../../../src/modules/messaging/store'
import { reminderMorning } from '../../support/agenda-time'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * 5.7: eventos `appointment.rescheduled` y `appointment.escalated` de punta a punta
 * (servicio de citas → outbox → manejador → WhatsApp simulado / escalación).
 */

const provider = fakeProvider('evolution')
const clock = testClock()
let t: TestApp
let admin: Client
let tenantId: string
let leadId: string
let appointmentId: string

const LEAD_PHONE = '+573104445566'
const inDays = (d: number, h = 15) => {
  const x = new Date(Date.now() + d * 86_400_000)
  x.setUTCHours(h, 0, 0, 0)
  return x.toISOString()
}

/**
 * los avisos al cliente por cambios del equipo respetan la franja de la Ley 2300: el reloj
 * de los avisos queda en una mañana hábil (después de "ahora", para que el outbox los tome).
 */
const NOTICE_TIME = reminderMorning()
async function flush() {
  clock.set(new Date(Math.max(Date.now() + 1000, NOTICE_TIME.getTime())))
  await dispatchOutbox(t.deps)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  const reg = await registerTenant(t.app)
  admin = reg.client
  tenantId = reg.tenantId
  await connectDefaultChannel(t, tenantId)
  leadId = (
    await admin.post<{ id: string }>('/v1/leads', {
      dataAuthorization: true,
      phone: LEAD_PHONE,
      name: 'Laura',
    })
  ).body.data.id
  const appt = await admin.post<{ id: string }>('/v1/appointments', {
    leadId,
    scheduledAt: inDays(3),
    assignedTo: reg.userId,
  })
  expect(appt.status).toBe(201)
  appointmentId = appt.body.data.id
  await flush()
  provider.clear()
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('eventos de citas (5.7)', () => {
  it('reprogramar emite appointment.rescheduled y avisa al asesor y al cliente', async () => {
    const res = await admin.patch(`/v1/appointments/${appointmentId}`, { scheduledAt: inDays(4) })
    expect(res.status).toBe(200)
    const [ev] = await t.admin<{ payload: { previousScheduledAt: string } }[]>`
      select payload from public.outbox_events
      where tenant_id = ${tenantId} and type = 'appointment.rescheduled'`
    expect(ev?.payload.previousScheduledAt).toBe(inDays(3))
    await flush()
    const texts = provider.sent.filter((s) => s.kind === 'text')
    // al cliente va la plantilla `cita_cambio` (por Meta sirve fuera de las 24 h); su texto
    // de respaldo es el de siempre.
    const toClient = provider.sent.find((s) => s.to === LEAD_PHONE)
    expect(toClient).toMatchObject({
      kind: 'template',
      template: {
        name: 'cita_cambio',
        params: ['Laura', expect.any(String), 'quedó reprogramada', expect.any(String)],
      },
    })
    expect(toClient?.template?.fallbackText).toMatch(/quedó reprogramada/)
    expect(texts.find((s) => s.to !== LEAD_PHONE)?.text).toMatch(/Cita reprogramada: Laura/)
    // Solo cambiar notas no emite reprogramación.
    provider.clear()
    await admin.patch(`/v1/appointments/${appointmentId}`, { notes: 'Traer documentos' })
    const [n] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.outbox_events
      where tenant_id = ${tenantId} and type = 'appointment.rescheduled'`
    expect(n?.n).toBe(1)
  })

  it('El aviso entregado al cliente queda en su chat (marcado) y en la memoria del Empleado IA, una sola vez', async () => {
    const rows = await t.admin<{ id: string; role: string; content: string; details: unknown }[]>`
      select m.id, m.role, m.content, m.details from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where c.lead_id = ${leadId} and m.details ->> 'automatic' = 'true'`
    // Uno por aviso entregado (agendada al crearla y reprogramada), ninguno repetido.
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.role === 'assistant')).toBe(true)
    expect(rows.filter((r) => /quedó reprogramada/.test(r.content))).toHaveLength(1)
    expect(rows.filter((r) => /quedó agendada/.test(r.content))).toHaveLength(1)
    expect(rows[0]?.details).toMatchObject({ automatic: true, notice: 'cita_cambio' })
    // La memoria del Empleado IA lo incluye como lo último que se le dijo al cliente.
    const [conv] = await t.admin<{ id: string }[]>`
      select id from public.conversations where lead_id = ${leadId} limit 1`
    const [probe] = await t.admin<{ id: string }[]>`
      insert into public.messages (tenant_id, conversation_id, role, content)
      values (${tenantId}, ${conv?.id ?? ''}, 'user', '¿Y la dirección?') returning id`
    const memory = await t.deps.data.withTenant(botCtx(tenantId), (tx) =>
      loadTurnMemory(tx, tenantId, leadId, { ids: [probe?.id ?? ''], lastId: probe?.id ?? '' }),
    )
    expect(
      memory.window.some((m) => m.role === 'assistant' && /quedó reprogramada/.test(m.content)),
    ).toBe(true)
  })

  it('El aviso al equipo usa el texto de la inmobiliaria (y el de siempre al quitarlo)', async () => {
    const set = await admin.patch('/v1/tenant', {
      settings: {
        notifications: {
          staff_texts: { appointment_rescheduled: 'MOVIDA {cliente}: {fecha_anterior} a {fecha}' },
        },
      },
    })
    expect(set.status).toBe(200)
    provider.clear()
    expect(
      (await admin.patch(`/v1/appointments/${appointmentId}`, { scheduledAt: inDays(5) })).status,
    ).toBe(200)
    await flush()
    const staff = provider.sent.filter((s) => s.kind === 'text' && s.to !== LEAD_PHONE)
    expect(staff).toHaveLength(1)
    expect(staff[0]?.text).toMatch(/^MOVIDA Laura: .+ a .+$/)
    expect(staff[0]?.text).not.toContain('Cita reprogramada')
    // Sin texto propio vuelve el de siempre.
    await admin.patch('/v1/tenant', { settings: { notifications: { staff_texts: {} } } })
    provider.clear()
    await admin.patch(`/v1/appointments/${appointmentId}`, { scheduledAt: inDays(6) })
    await flush()
    const back = provider.sent.filter((s) => s.kind === 'text' && s.to !== LEAD_PHONE)
    expect(back[0]?.text).toMatch(/^🔁 Cita reprogramada: Laura/)
  })

  it('escalar la cita abre una escalación alta para el lead con el motivo', async () => {
    const res = await admin.post(`/v1/appointments/${appointmentId}/escalate`, {
      reason: 'El cliente pide negociar el canon',
    })
    expect(res.status).toBe(200)
    await flush()
    const rows = await t.admin<{ priority: string; reason_detail: string; status: string }[]>`
      select priority, reason_detail, status from public.escalations
      where tenant_id = ${tenantId} and lead_id = ${leadId}`
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ priority: 'high', status: 'open' })
    expect(rows[0]?.reason_detail).toMatch(/escalada por un asesor: El cliente pide negociar/)
    // Reprocesar el evento no duplica la escalación (dedup por lead abierto).
    await t.admin`update public.outbox_events set processed_at = null, available_at = now() - interval '1 minute'
      where tenant_id = ${tenantId} and type = 'appointment.escalated'`
    await flush()
    const [again] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.escalations
      where tenant_id = ${tenantId} and lead_id = ${leadId}`
    expect(again?.n).toBe(1)
  })
})
