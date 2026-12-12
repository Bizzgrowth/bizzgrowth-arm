import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../src/integrations/testing'
import { sendReminders } from '../../src/jobs/automations'
import { outboxHandlers } from '../../src/jobs/outbox'
import { mintTurnToken } from '../../src/modules/messaging/turn-token'
import { bogota, businessWeek } from '../support/agenda-time'
import { type Client, cleanupTestData, registerTenant } from '../support/int-app'

/*
 * MATRIZ DE CASOS de los recordatorios, filas que necesitan el job y la base
 * (ASISTENTE-CONFIGURABLE.md §24; las puras están en `reminder-matrix.test.ts`). Valores por
 * defecto nuevos: solo el final, 1 h antes, con SÍ/NO. Inmobiliarias: D (valores por defecto),
 * M (zona de Ciudad de México) y F (plantillas rechazadas en Meta).
 */

const SERVICE_KEY = 's'.repeat(40)
const W = businessWeek(3)
const clock = testClock(bogota(W.mon, '07:00'))
const provider = fakeProvider('meta')
const ADVISOR_D = '+573009994401'
const ADVISOR_M = '+573009994402'
const ADVISOR_F = '+573009994403'
let seq = 0

let t: TestApp
let D: { tenantId: string; userId: string; client: Client }
let M: string
let F: string
let propD: string

async function bot(path: string, body: Record<string, unknown>, leadId: string) {
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: D.tenantId, leadId, conversationId: crypto.randomUUID(), phone: '' },
    clock.now(),
  )
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': D.tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify({ tenant_id: D.tenantId, ...body }),
  })
  return {
    status: res.status,
    data: ((await res.json()) as { data: Record<string, unknown> }).data,
  }
}

async function lead(tenant: string) {
  seq++
  const phone = `+5730088${String(seq).padStart(5, '0')}`
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${tenant}, ${phone}, 'Sofía') returning id`
  return { id: l?.id ?? '', phone }
}

async function appointment(
  tenant: string,
  leadId: string,
  when: Date,
  createdAt: Date,
  status = 'scheduled',
) {
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at)
    values (${tenant}, ${leadId}, ${when.toISOString()}, ${status}, ${createdAt.toISOString()})
    returning id`
  return a?.id ?? ''
}

const row = async (id: string) =>
  (
    await t.admin<
      { status: string; final: boolean; confirmation: string; notes: string | null }[]
    >`select status, reminder_1h_sent as final, client_confirmation as confirmation, notes
        from public.appointments where id = ${id}`
  )[0]

const to = (phone: string) => provider.sent.filter((s) => s.to === phone)
const names = (phone: string) => to(phone).map((s) => s.template?.name ?? `texto: ${s.text}`)

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  const d = await registerTenant(t.app)
  const m = await registerTenant(t.app)
  const f = await registerTenant(t.app)
  D = d
  M = m.tenantId
  F = f.tenantId
  await connectDefaultChannel(t, D.tenantId, 'meta')
  await connectDefaultChannel(t, M, 'meta')
  const channelF = await connectDefaultChannel(t, F, 'meta')
  await t.admin`update public.users set phone = ${ADVISOR_D} where tenant_id = ${D.tenantId}`
  await t.admin`update public.users set phone = ${ADVISOR_M} where tenant_id = ${M}`
  await t.admin`update public.users set phone = ${ADVISOR_F} where tenant_id = ${F}`
  await t.admin`update public.tenants set settings = settings || ${t.admin.json({ timezone: 'America/Mexico_City' } as never)}
    where id = ${M}`
  // F: Meta rechazó las plantillas de recordatorio al cliente.
  const rejected = { status: 'rejected' }
  await t.admin`update public.whatsapp_channels set templates_state = ${t.admin.json({
    remote: { recordatorio_24h_confirmar: rejected, recordatorio_1h: rejected },
  } as never)} where id = ${channelF}`
  for (const day of [1, 2, 3, 4, 5]) {
    await t.admin`insert into public.advisor_availability (tenant_id, user_id, day_of_week, start_time, end_time)
      values (${D.tenantId}, ${D.userId}, ${day}, '08:00', '17:00')`
  }
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${D.tenantId}, 'Apto matriz', 'apartment', 'sale', 350000000, 'Medellín', 'Antioquia', ${['/media/x/1.jpg']})
    returning id`
  propD = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  // Base compartida: lo de otras pruebas no cuenta; lo de esta prueba se cierra al terminar.
  await t.admin`update public.appointments set reminder_24h_sent = true, reminder_1h_sent = true
    where tenant_id not in (${D.tenantId}, ${M}, ${F})`
  await t.admin`update public.appointments set status = 'cancelled'
    where tenant_id in (${D.tenantId}, ${M}, ${F}) and status <> 'cancelled'`
})

describe('matriz de recordatorios (job)', () => {
  it('M1: agendada a las 5:00 para las 8:00 → el final a las 7:00 con SÍ/NO, una sola vez', async () => {
    const l = await lead(D.tenantId)
    const id = await appointment(D.tenantId, l.id, bogota(W.wed, '08:00'), bogota(W.wed, '05:00'))
    clock.set(bogota(W.wed, '06:55'))
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(W.wed, '07:00'))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(names(l.phone)).toEqual(['recordatorio_24h_confirmar'])
    expect(names(ADVISOR_D)).toEqual(['recordatorio_1h'])
    expect(await row(id)).toMatchObject({ final: true, confirmation: 'pending' })
    clock.set(bogota(W.wed, '07:05'))
    expect(await sendReminders(t.deps)).toBe(0)
    expect(to(l.phone)).toHaveLength(1)
  })

  it('M2: agendada a las 7:30 para las 8:00 → nada, sin la nota de la Ley 2300', async () => {
    const l = await lead(D.tenantId)
    const id = await appointment(D.tenantId, l.id, bogota(W.wed, '08:00'), bogota(W.wed, '07:30'))
    clock.set(bogota(W.wed, '07:31'))
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(W.wed, '07:45'))
    expect(await sendReminders(t.deps)).toBe(0)
    expect(provider.sent).toHaveLength(0)
    expect(await row(id)).toMatchObject({ final: true, notes: null })
  })

  it('M3: visita del sábado 8:00 → no se adelanta a la noche del viernes; nota skipped_hours', async () => {
    const sat = new Date(Date.parse(`${W.fri}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    const l = await lead(D.tenantId)
    const id = await appointment(D.tenantId, l.id, bogota(sat, '08:00'), bogota(W.mon, '07:00'))
    for (const hhmm of ['17:00', '18:59']) {
      clock.set(bogota(W.fri, hhmm))
      expect(await sendReminders(t.deps)).toBe(0)
    }
    expect(provider.sent).toHaveLength(0)
    const r = await row(id)
    expect(r?.final).toBe(true)
    expect(r?.notes).toContain('skipped_hours')
  })

  it('M4: reprogramada → el plan se recalcula, sale para la nueva hora y no se duplica', async () => {
    clock.set(bogota(W.mon, '07:00'))
    const l = await lead(D.tenantId)
    const created = await bot(
      'create-appointment',
      { lead_id: l.id, property_id: propD, scheduled_at: bogota(W.tue, '10:00').toISOString() },
      l.id,
    )
    expect(created.status).toBe(201)
    const id = created.data.appointment_id as string
    clock.set(bogota(W.tue, '09:00'))
    expect(await sendReminders(t.deps)).toBe(1)
    clock.set(bogota(W.tue, '09:05'))
    const moved = await bot(
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: bogota(W.thu, '10:00').toISOString() },
      l.id,
    )
    expect(moved.status).toBe(200)
    expect(moved.data.reminders).toMatchObject({
      first: { status: 'off' },
      final: { status: 'planned', at: `${W.thu}T09:00:00-05:00`, asks_confirmation: true },
    })
    expect(await row(id)).toMatchObject({ final: false, confirmation: 'not_requested' })
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(W.thu, '09:00'))
    expect(await sendReminders(t.deps)).toBe(1)
    clock.set(bogota(W.thu, '09:10'))
    expect(await sendReminders(t.deps)).toBe(0)
    expect(names(l.phone)).toEqual(['recordatorio_24h_confirmar', 'recordatorio_24h_confirmar'])
  })

  it('M5: cancelada, no asistió o pendiente del propietario → no sale nada', async () => {
    const l = await lead(D.tenantId)
    const booked = bogota(W.mon, '07:00')
    const ids = [
      await appointment(D.tenantId, l.id, bogota(W.wed, '10:00'), booked, 'cancelled'),
      await appointment(D.tenantId, l.id, bogota(W.wed, '11:00'), booked, 'no_show'),
      await appointment(D.tenantId, l.id, bogota(W.wed, '12:00'), booked, 'pending_approval'),
    ]
    for (const hhmm of ['09:00', '10:00', '11:00']) {
      clock.set(bogota(W.wed, hhmm))
      expect(await sendReminders(t.deps)).toBe(0)
    }
    expect(provider.sent).toHaveLength(0)
    // M7: el propietario la aprueba a tiempo → sale su recordatorio.
    await t.admin`update public.appointments set status = 'scheduled' where id = ${ids[2] ?? ''}`
    expect(await sendReminders(t.deps)).toBe(1)
    expect(names(l.phone)).toEqual(['recordatorio_24h_confirmar'])
  })

  it('El cliente responde SÍ → el equipo recibe el aviso una sola vez, con el enlace de la ficha', async () => {
    clock.set(bogota(W.mon, '07:00'))
    provider.clear()
    const l = await lead(D.tenantId)
    const created = await bot(
      'create-appointment',
      { lead_id: l.id, property_id: propD, scheduled_at: bogota(W.thu, '15:00').toISOString() },
      l.id,
    )
    const id = created.data.appointment_id as string
    await t.admin`update public.appointments set client_confirmation = 'pending',
      confirmation_requested_at = ${clock.now().toISOString()} where id = ${id}`
    provider.clear()
    const r = await bot('confirm-attendance', { response: 'yes' }, l.id)
    expect(r.data).toMatchObject({ recorded: 'confirmed' })
    // El evento se reintenta: el equipo no recibe el aviso dos veces.
    for (let i = 0; i < 2; i++) {
      await outboxHandlers['appointment.client_confirmed'](t.deps, D.tenantId, {
        appointmentId: id,
      })
    }
    const texts = to(ADVISOR_D).map((s) => s.text ?? '')
    expect(texts).toHaveLength(1)
    expect(texts[0]).toMatch(/Asistencia confirmada/)
    expect(texts[0]).toMatch(/Sofía/)
    expect(texts[0]).toMatch(/Ver la propiedad:\nhttp/)
  })

  it('M6: el cliente responde NO → la visita sigue, el asesor recibe el aviso y no sale más nada', async () => {
    clock.set(bogota(W.mon, '07:00'))
    const l = await lead(D.tenantId)
    const created = await bot(
      'create-appointment',
      { lead_id: l.id, property_id: propD, scheduled_at: bogota(W.wed, '15:00').toISOString() },
      l.id,
    )
    const id = created.data.appointment_id as string
    await t.admin`update public.appointments set client_confirmation = 'pending',
      confirmation_requested_at = ${clock.now().toISOString()} where id = ${id}`
    const r = await bot('confirm-attendance', { response: 'no', note: 'me salió un viaje' }, l.id)
    expect(r.data).toMatchObject({ recorded: 'declined', status: 'scheduled' })
    expect(await row(id)).toMatchObject({ status: 'scheduled', confirmation: 'declined' })
    await outboxHandlers['appointment.client_declined'](t.deps, D.tenantId, {
      appointmentId: id,
      note: 'me salió un viaje',
    })
    expect(to(ADVISOR_D).map((s) => s.text)).toEqual([
      expect.stringMatching(
        /no podrá asistir.*Sofía.*Dijo:\* me salió un viaje.*NO podrá asistir.*sigue agendada: llámalo/s,
      ),
    ])
    provider.clear()
    clock.set(bogota(W.wed, '14:00'))
    expect(await sendReminders(t.deps)).toBe(0)
    expect(provider.sent).toHaveLength(0)
    const panel = await D.client.get<{ final: { status: string } }>(
      `/v1/appointments/${id}/reminders`,
    )
    expect(panel.body.data.final.status).toBe('declined')
  })

  it('M8: tres visitas del mismo cliente el mismo día → 2 al cliente; la tercera, al asesor', async () => {
    const l = await lead(D.tenantId)
    const booked = bogota(W.mon, '07:00')
    const ids = [
      await appointment(D.tenantId, l.id, bogota(W.thu, '10:00'), booked),
      await appointment(D.tenantId, l.id, bogota(W.thu, '12:00'), booked),
      await appointment(D.tenantId, l.id, bogota(W.thu, '15:00'), booked),
    ]
    for (const hhmm of ['09:00', '11:00', '14:00']) {
      clock.set(bogota(W.thu, hhmm))
      await sendReminders(t.deps)
      // El registro toma la hora real de la base; el tope cuenta 24 h del reloj de la prueba.
      await t.admin`update public.notification_logs set created_at = ${clock.now().toISOString()}
        where recipient_phone = ${l.phone}`
    }
    expect(to(l.phone)).toHaveLength(2)
    const advisor = names(ADVISOR_D)
    expect(advisor.filter((n) => n === 'recordatorio_1h')).toHaveLength(3)
    expect(advisor.at(-1)).toMatch(/no le llegó a Sofía: el cliente ya recibió 2 avisos hoy/)
    expect((await row(ids[2] ?? ''))?.notes).toContain('2 avisos hoy')
  })

  it('M9: zona de la inmobiliaria (Ciudad de México): 8:00 local → sale a las 7:00 local', async () => {
    const l = await lead(M)
    await appointment(M, l.id, new Date(`${W.wed}T08:00:00-06:00`), bogota(W.mon, '07:00'))
    // 7:00 en Bogotá son las 6:00 en México: aún no.
    clock.set(new Date(`${W.wed}T06:55:00-06:00`))
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(new Date(`${W.wed}T07:00:00-06:00`))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(names(l.phone)).toEqual(['recordatorio_24h_confirmar'])
    expect(names(ADVISOR_M)).toEqual(['recordatorio_1h'])
  })

  it('M10: el job se atrasó → no sale, nota «no salió a tiempo» una sola vez', async () => {
    const l = await lead(D.tenantId)
    const id = await appointment(D.tenantId, l.id, bogota(W.fri, '10:00'), bogota(W.mon, '07:00'))
    clock.set(bogota(W.fri, '09:40'))
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(W.fri, '09:45'))
    expect(await sendReminders(t.deps)).toBe(0)
    expect(provider.sent).toHaveLength(0)
    const r = await row(id)
    expect(r?.final).toBe(false)
    expect(r?.notes?.match(/Recordatorio final no salió a tiempo/g)).toHaveLength(1)
    // El panel lo muestra «no salió a tiempo» (`reminder-matrix.test.ts`, M10).
  })

  it('M11: Meta sin la plantilla aprobada → al cliente no se intenta; el asesor lo sabe', async () => {
    const l = await lead(F)
    const id = await appointment(F, l.id, bogota(W.thu, '11:00'), bogota(W.mon, '07:00'))
    clock.set(bogota(W.thu, '10:00'))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(to(l.phone)).toHaveLength(0)
    const advisor = names(ADVISOR_F)
    expect(advisor[0]).toBe('recordatorio_1h')
    expect(advisor[1]).toMatch(
      /no le llegó a Sofía: la plantilla «recordatorio_1h» no está aprobada/,
    )
    expect((await row(id))?.notes).toContain('no está aprobada en Meta')
    const [n] = await t.admin<{ n: number }[]>`
      select client_notices_sent as n from public.appointments where id = ${id}`
    expect(n?.n).toBe(0)
  })
})
