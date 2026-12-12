import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { alertUnconfirmed, sendReminders } from '../../../src/jobs/automations'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { bogota, businessWeek } from '../../support/agenda-time'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Daniel escribió con el número oculto (LID, sin celular):
 *  - el recordatorio al cliente SÍ sale por su dirección LID aunque no haya teléfono;
 *  - si no responde al SÍ/NO en el plazo del nodo Recordatorios, el equipo recibe UN aviso con
 *    cómo contactarlo (sin celular: «escríbele desde el chat» + enlace al chat);
 *  - sin aviso si respondió, canceló, ya pasó la hora o el ajuste está apagado;
 *  - `create-appointment` avisa `missing_phone` al Empleado IA cuando el lead no tiene celular.
 */

const SERVICE_KEY = 's'.repeat(40)
const W = businessWeek(3)
const clock = testClock(bogota(W.mon, '07:00'))
const provider = fakeProvider('evolution')
const ADVISOR = '+573009997701'
const LID = '98765432101234'

let t: TestApp
let R: Awaited<ReturnType<typeof registerTenant>>
let tenantId: string
let userId: string
let propId: string
let seq = 0

async function bot(path: string, body: Record<string, unknown>, leadId: string) {
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId, leadId, conversationId: crypto.randomUUID(), phone: '' },
    clock.now(),
  )
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify({ tenant_id: tenantId, ...body }),
  })
  return { status: res.status, body: (await res.json()) as { data: Record<string, unknown> } }
}

/** Lead de WhatsApp: con celular o, si no, solo con su LID (identidad oculta). */
async function lead(withPhone: boolean) {
  seq++
  const phone = withPhone ? `+5730099${String(seq).padStart(5, '0')}` : null
  const lid = withPhone ? null : `${LID}${seq}`
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, whatsapp_lid, name)
    values (${tenantId}, ${phone}, ${lid}, 'Andrés Pérez Morales') returning id`
  return l?.id ?? ''
}

async function book(leadId: string, when: Date) {
  const r = await bot(
    'create-appointment',
    { lead_id: leadId, property_id: propId, scheduled_at: when.toISOString() },
    leadId,
  )
  expect(r.status).toBe(201)
  return r
}

const staffTexts = () => provider.sent.filter((s) => s.to === ADVISOR).map((s) => s.text)
const apptState = async (id: string) =>
  (
    await t.admin<{ client_confirmation: string }[]>`
      select client_confirmation from public.appointments where id = ${id}`
  )[0]?.client_confirmation

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  R = await registerTenant(t.app)
  tenantId = R.tenantId
  userId = R.userId
  await connectDefaultChannel(t, tenantId, 'evolution')
  await t.admin`update public.users set phone = ${ADVISOR} where tenant_id = ${tenantId}`
  for (const d of [1, 2, 3, 4, 5]) {
    await t.admin`insert into public.advisor_availability (tenant_id, user_id, day_of_week, start_time, end_time)
      values (${tenantId}, ${userId}, ${d}, '08:00', '17:00')`
  }
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${tenantId}, 'Apartamento 404', 'apartment', 'sale', 420000000, 'Medellín', 'Antioquia', ${['/media/x/1.jpg']})
    returning id`
  propId = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('create-appointment avisa si falta el celular', () => {
  it('sin celular: missing_phone; con celular: no viene', async () => {
    const sin = await book(await lead(false), bogota(W.tue, '10:00'))
    expect(sin.body.data.missing_phone).toBe(true)
    const con = await book(await lead(true), bogota(W.tue, '14:00'))
    expect(con.body.data.missing_phone).toBeUndefined()
  })
})

describe('recordatorio y seguimiento con el número oculto', () => {
  it('el recordatorio sale por el LID y, sin respuesta, el equipo recibe un solo aviso', async () => {
    const l = await lead(false)
    const created = await book(l, bogota(W.wed, '15:00'))
    const id = created.body.data.appointment_id as string
    provider.clear()
    // Final: 1 h antes, con el SÍ/NO → al LID del cliente, sin teléfono.
    clock.set(bogota(W.wed, '14:00'))
    expect(await sendReminders(t.deps)).toBeGreaterThanOrEqual(1)
    const toClient = provider.sent.filter((s) => s.to.includes('@lid') && s.to.includes(LID))
    expect(toClient.length).toBeGreaterThanOrEqual(1)
    expect(await apptState(id)).toBe('pending')

    // Plazo por defecto: 30 min después de pedir la confirmación.
    clock.set(bogota(W.wed, '14:29'))
    expect(await alertUnconfirmed(t.deps)).toBe(0)
    clock.set(bogota(W.wed, '14:30'))
    expect(await alertUnconfirmed(t.deps)).toBe(1)
    const text = staffTexts().at(-1) ?? ''
    expect(text).toContain('Andrés Pérez Morales no ha confirmado su visita')
    expect(text).toContain('Apartamento 404')
    expect(text).toContain('WhatsApp no comparte su número: escríbele desde el chat')
    expect(text).toContain('/bandeja?c=')
    // Una sola vez por cita.
    clock.set(bogota(W.wed, '14:40'))
    expect(await alertUnconfirmed(t.deps)).toBe(0)
  })

  it('sin aviso si el cliente respondió, la cita se canceló o ya pasó la hora', async () => {
    const answered = await book(await lead(true), bogota(W.thu, '09:00'))
    const cancelled = await book(await lead(true), bogota(W.thu, '12:00'))
    const past = await book(await lead(true), bogota(W.thu, '15:00'))
    const ids = [answered, cancelled, past].map((r) => r.body.data.appointment_id as string) as [
      string,
      string,
      string,
    ]
    const requested = bogota(W.thu, '07:00')
    for (const id of ids) {
      await t.admin`update public.appointments set client_confirmation = 'pending',
        confirmation_requested_at = ${requested} where id = ${id}`
    }
    await t.admin`update public.appointments set client_confirmation = 'confirmed' where id = ${ids[0]}`
    await t.admin`update public.appointments set status = 'cancelled' where id = ${ids[1]}`
    provider.clear()
    clock.set(bogota(W.thu, '08:00'))
    // Solo queda pendiente la de las 14:00; con las otras dos no se avisa.
    await t.admin`update public.appointments set client_confirmation = 'confirmed' where id = ${ids[2]}`
    expect(await alertUnconfirmed(t.deps)).toBe(0)
    expect(staffTexts()).toHaveLength(0)
    // Pendiente pero la visita ya pasó: tampoco.
    await t.admin`update public.appointments set client_confirmation = 'pending' where id = ${ids[2]}`
    clock.set(bogota(W.thu, '16:00'))
    expect(await alertUnconfirmed(t.deps)).toBe(0)
  })

  it('apagado en el nodo Recordatorios (ajuste del panel): no avisa', async () => {
    const id = (await book(await lead(false), bogota(W.fri, '10:00'))).body.data
      .appointment_id as string
    await t.admin`update public.appointments set client_confirmation = 'pending',
      confirmation_requested_at = ${bogota(W.fri, '07:00')} where id = ${id}`
    await R.client.get('/v1/assistant')
    const patch = await R.client.patch('/v1/assistant/draft/nodes/reminders', {
      expectedRevision: 0,
      values: { unconfirmed_alert: false },
    })
    expect(patch.status).toBe(200)
    const pub = await R.client.post('/v1/assistant/publish', {
      expectedRevision: 1,
      note: 'prueba',
    })
    expect(pub.status).toBe(200)
    provider.clear()
    clock.set(bogota(W.fri, '08:00'))
    expect(await alertUnconfirmed(t.deps)).toBe(0)
    expect(staffTexts()).toHaveLength(0)
  })
})
