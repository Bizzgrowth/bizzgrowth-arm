import { colombianHolidays } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../src/integrations/testing'
import type { InboundMessage } from '../../src/integrations/whatsapp'
import { askVisitOutcome, sendReminders } from '../../src/jobs/automations'
import { serializeInbound } from '../../src/modules/messaging/pipeline'
import { bogota, reminderMorning } from '../support/agenda-time'
import { cleanupTestData, registerTenant } from '../support/int-app'

/*
 * (ASISTENTE-CONFIGURABLE.md §8): avisos de citas sin spam, con reloj simulado y 2
 * inmobiliarias. Franja de la Ley 2300 con festivos y "último momento permitido", topes (3 por
 * cita, 2 por cliente al día), opt-out, confirmación SÍ/NO (botón, texto corto, ambiguo → IA) y
 * la pregunta de no-show al asesor una sola vez. A publica los DOS recordatorios (24 h y 1 h) y
 * «Cancelar la visita si responde NO» (por defecto solo el final y el NO no cancela; esos
 * valores se prueban en `reminder-matrix.int.test.ts`).
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR
const ADVISOR = '+573009991111'
const CLIENT = '+573001112222'
const provider = fakeProvider('meta')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: { tenantId: string; channelId: string }
let B: string
let seq = 0

const isHoliday = (ymd: string) => colombianHolidays(Number(ymd.slice(0, 4))).includes(ymd)
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** Lunes hábil cuyo sábado anterior también es hábil (≥ 5 días). */
function mondayAfterWeekend(): { sat: string; sun: string; mon: string } {
  for (let i = 5; i < 90; i++) {
    const mon = ymd(Date.now() + i * DAY)
    if (new Date(`${mon}T12:00:00Z`).getUTCDay() !== 1) continue
    const sat = ymd(Date.parse(`${mon}T12:00:00Z`) - 2 * DAY)
    const sun = ymd(Date.parse(`${mon}T12:00:00Z`) - DAY)
    if (!isHoliday(mon) && !isHoliday(sat)) return { sat, sun, mon }
  }
  throw new Error('sin lunes')
}

async function lead(tenant: string, phone = CLIENT) {
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${tenant}, ${phone}, 'Valentina') returning id`
  return l?.id ?? ''
}

async function appointment(tenant: string, leadId: string, at: Date, extra = '') {
  const created = new Date(at.getTime() - 4 * DAY).toISOString()
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at, notes)
    values (${tenant}, ${leadId}, ${at.toISOString()}, 'scheduled', ${created}, ${extra || null})
    returning id`
  return a?.id ?? ''
}

const row = async (id: string) =>
  (
    await t.admin<
      {
        status: string
        reminder_24h_sent: boolean
        reminder_1h_sent: boolean
        client_confirmation: string
        client_notices_sent: number
        cancelled_by: string | null
        cancelled_late: boolean
        notes: string | null
        outcome_requested_at: Date | null
      }[]
    >`select status, reminder_24h_sent, reminder_1h_sent, client_confirmation, client_notices_sent,
        cancelled_by, cancelled_late, notes, outcome_requested_at from public.appointments where id = ${id}`
  )[0]

const toClient = () => provider.sent.filter((s) => s.to === CLIENT)
const toAdvisor = () => provider.sent.filter((s) => s.to === ADVISOR)

function msg(overrides: Partial<InboundMessage>): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'meta',
    from: CLIENT,
    replyTo: CLIENT,
    messageId: `REM-${seq}-${Date.now()}`,
    type: 'text',
    text: '',
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Valentina',
    timestamp: clock.now(),
    ...overrides,
  }
}

async function receive(m: InboundMessage) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  B = b.tenantId
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId, 'meta') }
  await a.client.get('/v1/assistant')
  const both = await a.client.patch('/v1/assistant/draft/nodes/reminders', {
    expectedRevision: 0,
    values: { first_reminder: true, final_reminder_hours: 1, decline_cancels: true },
  })
  expect(both.status).toBe(200)
  const pubA = await a.client.post('/v1/assistant/publish', { expectedRevision: 1, note: 'prueba' })
  expect(pubA.status).toBe(200)
  // el ÚNICO interruptor es el nodo Recordatorios publicado (la automatización se retiró).
  await b.client.get('/v1/assistant')
  const off = await b.client.patch('/v1/assistant/draft/nodes/reminders', {
    expectedRevision: 0,
    values: { enabled: false },
  })
  expect(off.status).toBe(200)
  const pub = await b.client.post('/v1/assistant/publish', {
    expectedRevision: 1,
    note: 'Sin recordatorios',
  })
  expect(pub.status).toBe(200)
  await connectDefaultChannel(t, B, 'meta')
  await t.admin`update public.users set phone = ${ADVISOR} where tenant_id = ${A.tenantId}`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  t.queue.clear()
  await t.admin`delete from public.leads where tenant_id in (${A.tenantId}, ${B})`
  await t.admin`delete from public.notification_logs where tenant_id in (${A.tenantId}, ${B})`
  await t.admin`delete from public.excluded_contacts where tenant_id = ${A.tenantId}`
  // Solo estas dos inmobiliarias (la base de pruebas es compartida: el seed y otros archivos dejan
  // citas): las de los demás quedan como ya avisadas y con el resultado ya preguntado.
  await t.admin`update public.appointments set reminder_24h_sent = true, reminder_1h_sent = true,
      outcome_requested_at = coalesce(outcome_requested_at, now())
    where tenant_id not in (${A.tenantId}, ${B})`
})

describe('franja de la Ley 2300', () => {
  it('visita del lunes 8:00: el de 24 h sale el sábado antes de las 15:00; el domingo no', async () => {
    const w = mondayAfterWeekend()
    const id = await appointment(A.tenantId, await lead(A.tenantId), bogota(w.mon, '08:00'))
    clock.set(bogota(w.sat, '11:00'))
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(w.sat, '14:52'))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(toClient().map((s) => s.template?.name)).toEqual(['recordatorio_24h_confirmar'])
    expect(toClient()[0]?.template?.buttons?.map((b) => b.payload)).toEqual([
      `appt_confirm:${id}`,
      `appt_decline:${id}`,
    ])
    expect(toAdvisor().map((s) => s.template?.name)).toEqual(['recordatorio_24h'])
    expect(await row(id)).toMatchObject({
      reminder_24h_sent: true,
      client_confirmation: 'pending',
      client_notices_sent: 1,
    })
    // El de 1 h de una visita a las 8:00 del lunes sale a las 7:00 (dentro de la franja).
    provider.clear()
    clock.set(bogota(w.mon, '07:05'))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(toClient().map((s) => s.template?.name)).toEqual(['recordatorio_1h'])
  })

  it('el domingo nada sale; el de 1 h de una visita en domingo no sale y queda la traza', async () => {
    const w = mondayAfterWeekend()
    const id = await appointment(A.tenantId, await lead(A.tenantId), bogota(w.sun, '11:00'))
    clock.set(bogota(w.sun, '10:00'))
    expect(await sendReminders(t.deps)).toBe(0)
    expect(provider.sent).toHaveLength(0)
    const r = await row(id)
    expect(r?.reminder_1h_sent).toBe(true)
    expect(r?.notes).toContain('skipped_hours')
  })
})

describe('topes y opt-out', () => {
  it('3 avisos por cita: el cuarto no llega al cliente (el asesor recibe el suyo y lo sabe)', async () => {
    clock.set(reminderMorning())
    const id = await appointment(
      A.tenantId,
      await lead(A.tenantId),
      new Date(clock.now().getTime() + DAY),
    )
    await t.admin`update public.appointments set client_notices_sent = 3 where id = ${id}`
    await sendReminders(t.deps)
    expect(toClient()).toHaveLength(0)
    // su recordatorio y el aviso de que al cliente no le llegó (nunca en silencio).
    expect(toAdvisor()).toHaveLength(2)
    expect(toAdvisor()[1]?.text).toMatch(/no le llegó a Valentina: esta cita ya tuvo 3 avisos/)
    expect((await row(id))?.notes).toContain('3 avisos')
  })

  it('2 por cliente al día: con dos avisos en las últimas 24 h no se envía otro', async () => {
    clock.set(reminderMorning())
    const id = await appointment(
      A.tenantId,
      await lead(A.tenantId),
      new Date(clock.now().getTime() + DAY),
    )
    for (let i = 0; i < 2; i++) {
      await t.admin`insert into public.notification_logs
        (tenant_id, channel, recipient_phone, recipient_name, recipient_type, status, created_at)
        values (${A.tenantId}, 'meta_whatsapp', ${CLIENT}, 'Valentina', 'client', 'sent',
                ${new Date(clock.now().getTime() - HOUR).toISOString()})`
    }
    await sendReminders(t.deps)
    expect(toClient()).toHaveLength(0)
    expect((await row(id))?.client_notices_sent).toBe(0)
  })

  it('"no me escriban" (opt_out) se respeta', async () => {
    clock.set(reminderMorning())
    const id = await appointment(
      A.tenantId,
      await lead(A.tenantId),
      new Date(clock.now().getTime() + DAY),
    )
    await t.admin`insert into public.excluded_contacts (tenant_id, phone, reason, source)
      values (${A.tenantId}, ${CLIENT}, 'Pidió que no le escriban', 'opt_out')`
    await sendReminders(t.deps)
    expect(toClient()).toHaveLength(0)
    expect((await row(id))?.notes).toContain('pidió no recibir mensajes')
  })

  it('la otra inmobiliaria (recordatorios apagados) no recibe nada', async () => {
    clock.set(reminderMorning())
    await appointment(B, await lead(B), new Date(clock.now().getTime() + DAY))
    expect(await sendReminders(t.deps)).toBe(0)
    expect(provider.sent).toHaveLength(0)
  })
})

describe('confirmación SÍ/NO', () => {
  async function pending() {
    clock.set(reminderMorning())
    const leadId = await lead(A.tenantId)
    const id = await appointment(A.tenantId, leadId, new Date(clock.now().getTime() + DAY))
    await sendReminders(t.deps)
    expect((await row(id))?.client_confirmation).toBe('pending')
    return { id, leadId }
  }

  it('botón SÍ → confirmada (sin cancelar) y la IA responde con la cita ya registrada', async () => {
    const { id } = await pending()
    ai.runs.splice(0)
    await receive(
      msg({ type: 'button', text: 'Sí, asistiré', buttonPayload: `appt_confirm:${id}` }),
    )
    expect(await row(id)).toMatchObject({ client_confirmation: 'confirmed', status: 'scheduled' })
    clock.set(new Date(clock.now().getTime() + 60_000))
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    const appts = ai.runs.at(-1)?.appointments ?? []
    expect(appts.find((a) => a.id === id)?.client_confirmation).toBe('confirmed')
  })

  it('texto corto "no puedo" → cancelada por el cliente, no tardía; aviso interno al asesor', async () => {
    const { id } = await pending()
    await receive(msg({ text: 'no puedo' }))
    expect(await row(id)).toMatchObject({
      status: 'cancelled',
      client_confirmation: 'declined',
      cancelled_by: 'client',
      cancelled_late: false,
    })
    const [ev] = await t.admin<{ payload: Record<string, unknown> }[]>`
      select payload from public.outbox_events where type = 'appointment.cancelled'
        and payload->>'appointmentId' = ${id}`
    expect(ev?.payload).toMatchObject({ by: 'client', declinedReminder: true })
  })

  it('lo ambiguo no se registra solo: lo resuelve la IA (confirmación pendiente en el contexto)', async () => {
    const { id } = await pending()
    ai.runs.splice(0)
    await receive(msg({ text: 'sí pero quizá llego un poco tarde' }))
    expect((await row(id))?.client_confirmation).toBe('pending')
    clock.set(new Date(clock.now().getTime() + 60_000))
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    expect(ai.runs.at(-1)?.appointments.find((a) => a.id === id)?.client_confirmation).toBe(
      'pending',
    )
  })
})

describe('no-show', () => {
  it('pasada la visita + 30 min sin resultado: se pregunta al asesor UNA vez (nunca al cliente)', async () => {
    clock.set(reminderMorning())
    const leadId = await lead(A.tenantId)
    const id = await appointment(A.tenantId, leadId, new Date(clock.now().getTime() - 2 * HOUR))
    // La base de pruebas es compartida: las citas sembradas (relativas a la hora real) de otras
    // inmobiliarias caían en la ventana según el día en que corre la prueba (lunes → 3 en vez de 1).
    await t.admin`update public.appointments set outcome_requested_at = now()
      where tenant_id <> ${A.tenantId} and outcome_requested_at is null`
    expect(await askVisitOutcome(t.deps)).toBe(1)
    expect(toAdvisor()[0]?.text).toMatch(/¿Se realizó la visita/)
    expect(toClient()).toHaveLength(0)
    expect((await row(id))?.outcome_requested_at).not.toBeNull()
    provider.clear()
    expect(await askVisitOutcome(t.deps)).toBe(0)
    expect(provider.sent).toHaveLength(0)
  })
})
