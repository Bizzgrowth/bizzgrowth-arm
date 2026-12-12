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
import { sendReminders, sendVisitSurveys } from '../../src/jobs/automations'
import { outboxHandlers } from '../../src/jobs/outbox'
import { serializeInbound } from '../../src/modules/messaging/pipeline'
import { bogota, businessWeek } from '../support/agenda-time'
import { chatWith, enableAutomation, fakeAutomationsAi } from '../support/client-automations'
import { cleanupTestData, registerTenant } from '../support/int-app'

/*
 * ENCUESTA después de la visita realizada (una vez por cita, horario legal, exclusiones,
 * respuesta por menú o interpretada por la IA, aislamiento) y confirmación con «Sí, voy» /
 * «Reprogramar» integrada al recordatorio (un solo mensaje; QR = menú numerado; elegir
 * «Reprogramar» deja la cita agendada, avisa al asesor y el Empleado IA la reagenda).
 */

const DAY = 86_400_000
const W = businessWeek(4)
const ADVISOR = '+573009995501'
const clock = testClock(bogota(W.tue, '13:30'))
const provider = fakeProvider('evolution')
const auto = fakeAutomationsAi()
const ai = fakeAi()
ai.ai.automations = auto.client
let t: TestApp
let S: Awaited<ReturnType<typeof registerTenant>> & { channelId: string }
let N: string
let seq = 0

const toPhone = (phone: string) => provider.sent.filter((s) => s.to === phone)
const survey = async (appointmentId: string) =>
  (
    await t.admin<
      {
        status: string
        rating: number | null
        comment: string | null
        skip_reason: string | null
      }[]
    >`select status, rating, comment, skip_reason from public.visit_surveys where appointment_id = ${appointmentId}`
  )[0]

async function visit(tenant: string, leadId: string, at: Date, status = 'completed') {
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, status, assigned_to, created_at)
    values (${tenant}, ${leadId}, ${at.toISOString()}, ${status},
      (select id from public.users where tenant_id = ${tenant} limit 1),
      ${new Date(at.getTime() - 2 * DAY).toISOString()})
    returning id`
  return a?.id ?? ''
}

async function receive(phone: string, text: string) {
  seq++
  const m: InboundMessage = {
    tenantId: S.tenantId,
    channelId: S.channelId,
    provider: 'evolution',
    from: phone,
    replyTo: phone,
    messageId: `T237-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Sofía',
    timestamp: clock.now(),
  }
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const s = await registerTenant(t.app)
  S = { ...s, channelId: await connectDefaultChannel(t, s.tenantId, 'evolution') }
  N = (await registerTenant(t.app)).tenantId
  await connectDefaultChannel(t, N, 'evolution')
  await t.admin`update public.users set phone = ${ADVISOR} where tenant_id = ${S.tenantId}`
  await enableAutomation(t, S.tenantId, 'visit_survey', { delay_hours: 2 })
  // S publica «Sí, voy» / «Reprogramar» en el nodo Recordatorios.
  await s.client.get('/v1/assistant')
  const patch = await s.client.patch('/v1/assistant/draft/nodes/reminders', {
    expectedRevision: 0,
    values: { offer_reschedule: true },
  })
  expect(patch.status).toBe(200)
  const pub = await s.client.post('/v1/assistant/publish', { expectedRevision: 1, note: 'prueba' })
  expect(pub.status).toBe(200)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  auto.surveys.length = 0
  clock.set(bogota(W.tue, '13:30'))
  await t.admin`update public.appointments set status = 'cancelled'
    where tenant_id in (${S.tenantId}, ${N}) and status in ('scheduled', 'confirmed')`
})

describe('encuesta después de la visita', () => {
  it('apagada = nada; encendida = UN menú 1–5 del Empleado IA, una sola vez por cita', async () => {
    const off = await chatWith(t, N, clock.now(), [['user', 'Hola, quiero visitar', 1]])
    await visit(N, off.leadId, bogota(W.tue, '10:00'))
    const c = await chatWith(t, S.tenantId, clock.now(), [['user', 'Hola, quiero visitar', 1]])
    const appt = await visit(S.tenantId, c.leadId, bogota(W.tue, '10:00'))
    // A las 12:30 aún no (10:00 + 1 h de visita + 2 h).
    clock.set(bogota(W.tue, '12:30'))
    await sendVisitSurveys(t.deps)
    expect(toPhone(c.phone)).toHaveLength(0)
    clock.set(bogota(W.tue, '13:30'))
    await sendVisitSurveys(t.deps)
    expect(toPhone(off.phone)).toHaveLength(0)
    expect(toPhone(c.phone)).toHaveLength(1)
    expect(toPhone(c.phone)[0]?.text).toMatch(/1 ⭐ Muy mala[\s\S]*5 ⭐ Excelente/)
    expect(await survey(appt)).toMatchObject({ status: 'sent', rating: null })
    const [msg] = await t.admin<
      { details: { automation?: string; menu?: { options: unknown[] } } }[]
    >`
      select details from public.messages where conversation_id = ${c.conversationId}
        and details -> 'menu' is not null`
    expect(msg?.details.automation).toBe('visit_survey')
    expect(msg?.details.menu?.options).toHaveLength(5)
    await sendVisitSurveys(t.deps)
    expect(toPhone(c.phone)).toHaveLength(1)
    const [n] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where tenant_id = ${S.tenantId} and action = 'automation.visit_survey.sent' and entity_id = ${appt}`
    expect(n?.n).toBe(1)
  })

  it('respuesta por el menú (número), comentario interpretado por la IA y lo ajeno no cuenta', async () => {
    const c = await chatWith(t, S.tenantId, clock.now(), [['user', 'Hola, quiero visitar', 1]])
    const appt = await visit(S.tenantId, c.leadId, bogota(W.tue, '10:00'))
    await sendVisitSurveys(t.deps)
    await receive(c.phone, '4')
    expect(await survey(appt)).toMatchObject({ status: 'answered', rating: 4, comment: null })
    expect(auto.surveys).toHaveLength(0) // el menú se resolvió sin IA
    auto.state.survey = { is_answer: true, rating: null, comment: 'El asesor fue muy amable' }
    await receive(c.phone, 'El asesor fue muy amable, gracias')
    expect(await survey(appt)).toMatchObject({ rating: 4, comment: 'El asesor fue muy amable' })
    expect(auto.surveys[0]).toMatchObject({ stage: 'comment' })
  })

  it('texto libre en otro idioma: la IA da la nota; si no responde a la encuesta, nada cambia', async () => {
    const c = await chatWith(t, S.tenantId, clock.now(), [['user', 'Hi, I want to visit', 1]])
    const appt = await visit(S.tenantId, c.leadId, bogota(W.tue, '10:00'))
    await sendVisitSurveys(t.deps)
    auto.state.survey = { is_answer: false, rating: null, comment: null }
    await receive(c.phone, 'How much is the other apartment?')
    expect(await survey(appt)).toMatchObject({ status: 'sent', rating: null })
    auto.state.survey = { is_answer: true, rating: 5, comment: 'Great visit' }
    await receive(c.phone, 'Great visit, five stars!')
    expect(await survey(appt)).toMatchObject({
      status: 'answered',
      rating: 5,
      comment: 'Great visit',
    })
    expect(auto.surveys.at(-1)).toMatchObject({
      stage: 'rating',
      reply: 'Great visit, five stars!',
    })
  })

  it('horario legal: sábado tarde y domingo se aplaza; sale el lunes a las 7:00', async () => {
    const sat = new Date(Date.parse(`${W.mon}T12:00:00Z`) - 2 * DAY).toISOString().slice(0, 10)
    const sun = new Date(Date.parse(`${W.mon}T12:00:00Z`) - DAY).toISOString().slice(0, 10)
    clock.set(bogota(sat, '16:00'))
    const c = await chatWith(t, S.tenantId, clock.now(), [['user', 'Hola, quiero visitar', 1]])
    const appt = await visit(S.tenantId, c.leadId, bogota(sat, '11:00'))
    await sendVisitSurveys(t.deps)
    clock.set(bogota(sun, '11:00'))
    await sendVisitSurveys(t.deps)
    expect(toPhone(c.phone)).toHaveLength(0)
    expect(await survey(appt)).toBeUndefined()
    clock.set(bogota(W.mon, '07:00'))
    await sendVisitSurveys(t.deps)
    expect(toPhone(c.phone)).toHaveLength(1)
  })

  it('exclusiones: excluido, chat tomado y contacto del equipo → no sale y queda `skipped`', async () => {
    const ex = await chatWith(t, S.tenantId, clock.now(), [['user', 'Hola', 1]])
    await t.admin`insert into public.excluded_contacts (tenant_id, phone, reason, source)
      values (${S.tenantId}, ${ex.phone}, 'no me escriban', 'opt_out')`
    const exAppt = await visit(S.tenantId, ex.leadId, bogota(W.tue, '10:00'))
    const tk = await chatWith(t, S.tenantId, clock.now(), [['user', 'Hola', 1]])
    await t.admin`update public.conversations set taken_by = ${S.userId} where id = ${tk.conversationId}`
    const tkAppt = await visit(S.tenantId, tk.leadId, bogota(W.tue, '10:00'))
    const team = await chatWith(t, S.tenantId, clock.now(), [['user', 'Hola', 1]], {
      phone: ADVISOR,
    })
    const teamAppt = await visit(S.tenantId, team.leadId, bogota(W.tue, '10:00'))
    await sendVisitSurveys(t.deps)
    expect(toPhone(ex.phone)).toHaveLength(0)
    expect(toPhone(tk.phone)).toHaveLength(0)
    expect(await survey(exAppt)).toMatchObject({ status: 'skipped', skip_reason: 'excluded' })
    expect(await survey(tkAppt)).toMatchObject({ status: 'skipped', skip_reason: 'taken' })
    expect(await survey(teamAppt)).toMatchObject({ status: 'skipped', skip_reason: 'team' })
  })

  it('reportes: promedio por asesor para el admin; otra inmobiliaria no ve nada (aislamiento)', async () => {
    // El período termina «ahora» (reloj de la base): las visitas de prueba van a la semana pasada.
    await t.admin`update public.appointments set scheduled_at = now() - interval '7 days'
      where tenant_id = ${S.tenantId} and status = 'completed'`
    const res = await S.client.get<{
      surveys: { answered: number; average: number | null; byAdvisor: { answered: number }[] }
    }>('/v1/dashboard/reports?period=last_90d')
    expect(res.status).toBe(200)
    expect(res.body.data.surveys.answered).toBeGreaterThanOrEqual(2)
    expect(res.body.data.surveys.average).not.toBeNull()
    expect(res.body.data.surveys.byAdvisor[0]?.answered).toBeGreaterThanOrEqual(2)
    const other = await (await registerTenant(t.app)).client.get<{
      surveys: { sent: number }
    }>('/v1/dashboard/reports?period=last_90d')
    expect(other.body.data.surveys.sent).toBe(0)
  })
})

describe('confirmación con «Sí, voy» / «Reprogramar»', () => {
  it('un solo mensaje con el menú; «Reprogramar» deja la cita agendada, avisa al asesor y guía a la IA', async () => {
    clock.set(bogota(W.wed, '09:00'))
    const c = await chatWith(t, S.tenantId, clock.now(), [['user', 'Quiero visitar', 2]])
    const appt = await visit(S.tenantId, c.leadId, bogota(W.wed, '10:00'), 'scheduled')
    await sendReminders(t.deps)
    const sent = toPhone(c.phone)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.text).toMatch(/Sí, voy[\s\S]*Reprogramar/)
    const [p] = await t.admin<
      { c: string }[]
    >`select client_confirmation as c from public.appointments where id = ${appt}`
    expect(p?.c).toBe('pending')
    await receive(c.phone, 'Reprogramar')
    const [r] = await t.admin<{ c: string; status: string }[]>`
      select client_confirmation as c, status from public.appointments where id = ${appt}`
    expect(r).toEqual({ c: 'reschedule_requested', status: 'scheduled' })
    const [ev] = await t.admin<
      { payload: Record<string, unknown> }[]
    >`select payload from public.outbox_events
      where tenant_id = ${S.tenantId} and type = 'appointment.client_declined'
      order by created_at desc limit 1`
    expect(ev?.payload).toMatchObject({ appointmentId: appt, reschedule: true })
    provider.clear()
    await outboxHandlers['appointment.client_declined'](t.deps, S.tenantId, {
      appointmentId: appt,
      note: null,
      reschedule: true,
    })
    expect(
      toPhone(ADVISOR)
        .map((s) => s.text)
        .join('\n'),
    ).toContain('pidió REPROGRAMAR')
    // El turno de la IA vio el estado para ofrecer horarios y mover la cita.
    const run = ai.runs.at(-1)
    expect(run?.appointments.find((a) => a.id === appt)?.client_confirmation).toBe(
      'reschedule_requested',
    )
    // No sale otro recordatorio de esa hora.
    provider.clear()
    await sendReminders(t.deps)
    expect(toPhone(c.phone)).toHaveLength(0)
  })

  it('«1» (Sí, voy) registra la confirmación del cliente', async () => {
    clock.set(bogota(W.thu, '09:00'))
    const c = await chatWith(t, S.tenantId, clock.now(), [['user', 'Quiero visitar', 2]])
    const appt = await visit(S.tenantId, c.leadId, bogota(W.thu, '10:00'), 'scheduled')
    await sendReminders(t.deps)
    await receive(c.phone, '1')
    const [r] = await t.admin<
      { c: string }[]
    >`select client_confirmation as c from public.appointments where id = ${appt}`
    expect(r?.c).toBe('confirmed')
  })
})
