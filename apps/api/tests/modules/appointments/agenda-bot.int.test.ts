import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { bogota, businessWeek } from '../../support/agenda-time'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * (agenda del asistente, ASISTENTE-CONFIGURABLE.md §7) por la pasarela del bot, con 2
 * inmobiliarias: cupos = propietario ∩ asesor − citas − bloqueos − festivos en la zona de la
 * inmobiliaria; dos solicitudes al mismo cupo → una 201 y la otra 409 SLOT_TAKEN con
 * alternativas; reprogramar (tope 2, aprobación del propietario, aviso interno); cancelación
 * tardía y NO al recordatorio como avisos internos. Reloj fijo: lunes 7:00 de una semana hábil.
 */

const SERVICE_KEY = 's'.repeat(40)
const W = businessWeek(3)
const clock = testClock(bogota(W.mon, '07:00'))
const provider = fakeProvider('meta')
const ADVISOR_PHONE = '+573009990101'

let t: TestApp
let A: string
let B: string
let adminA: string
let propOwner: string
let propFree: string
let propB: string
const leads: Record<string, string> = {}

const turnOf = (tenantId: string, leadId: string) =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId, leadId, conversationId: crypto.randomUUID(), phone: '' },
    clock.now(),
  )

async function bot(
  path: string,
  body: Record<string, unknown>,
  o: { tenant?: string; lead?: string; method?: string } = {},
) {
  const tenant = o.tenant ?? A
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: o.method ?? 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': tenant,
      ...(o.lead ? { 'X-Bot-Turn': turnOf(tenant, o.lead) } : {}),
    },
    body: JSON.stringify({ tenant_id: tenant, ...body }),
  })
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown> & { data: Record<string, unknown> },
  }
}

const local = (iso: string) => iso.slice(0, 16)
const at = (ymd: string, hhmm: string) => bogota(ymd, hhmm).toISOString()

async function lead(tenant: string, key: string, phone: string) {
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${tenant}, ${phone}, ${key}) returning id`
  leads[key] = l?.id ?? ''
  return leads[key] ?? ''
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = a.tenantId
  B = b.tenantId
  adminA = a.userId
  await connectDefaultChannel(t, A, 'meta')
  await t.admin`update public.users set phone = ${ADVISOR_PHONE} where tenant_id = ${A}`
  const [owner] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, requires_visit_approval)
    values (${A}, 'Dueña Agenda', '+573004441010', true) returning id`
  await t.admin`insert into public.owner_availability (owner_id, tenant_id, day_of_week, start_time, end_time)
    values (${owner?.id ?? ''}, ${A}, 2, '09:00', '12:00'), (${owner?.id ?? ''}, ${A}, 4, '14:00', '17:00')`
  const prop = async (tenant: string, title: string, ownerId: string | null) => {
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, owner_id, images)
      values (${tenant}, ${title}, 'apartment', 'sale', 350000000, 'Medellín', 'Antioquia', ${ownerId}, ${['/media/x/1.jpg']})
      returning id`
    return p?.id ?? ''
  }
  propOwner = await prop(A, 'Casa con dueña', owner?.id ?? null)
  propFree = await prop(A, 'Apto libre', null)
  propB = await prop(B, 'Casa de B', null)
  // Agenda del asesor: lunes a viernes 9–17 y un bloqueo el martes 10–11.
  for (const d of [1, 2, 3, 4, 5]) {
    await t.admin`insert into public.advisor_availability (tenant_id, user_id, day_of_week, start_time, end_time)
      values (${A}, ${adminA}, ${d}, '09:00', '17:00')`
  }
  await t.admin`insert into public.advisor_blocks (tenant_id, user_id, starts_at, ends_at, note)
    values (${A}, ${adminA}, ${at(W.tue, '10:00')}, ${at(W.tue, '11:00')}, 'Reunión')`
  for (const [k, p] of [
    ['uno', '+573001010001'],
    ['dos', '+573001010002'],
    ['tres', '+573001010003'],
    ['cuatro', '+573001010004'],
  ] as const) {
    await lead(A, k, p)
  }
  await lead(B, 'b', '+573001010009')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('get-free-slots', () => {
  it('propietario ∩ asesor − bloqueo, en días distintos y con el desfase de Bogotá', async () => {
    const r = await bot('get-free-slots', { property_id: propOwner }, { lead: leads.uno })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({
      timezone: 'America/Bogota',
      duration_minutes: 60,
      requires_approval: true,
    })
    const slots = r.body.data.slots as { start: string; end: string; label: string }[]
    expect(slots.length).toBeGreaterThan(3)
    // Martes: el bloqueo 10–11 (con el margen de 15 min) deja solo las 11:00.
    expect(slots[0]?.start).toBe(`${W.tue}T11:00:00-05:00`)
    for (const s of slots) {
      expect(s.start.endsWith('-05:00')).toBe(true)
      const day = s.start.slice(0, 10)
      const hhmm = s.start.slice(11, 16)
      expect([W.tue, W.thu, W.nextTue, W.nextThu]).toContain(day)
      if (day === W.tue || day === W.nextTue) expect(hhmm >= '09:00' && hhmm <= '11:00').toBe(true)
      else expect(hhmm >= '14:00' && hhmm <= '16:00').toBe(true)
      if (day === W.tue) expect(hhmm).toBe('11:00')
    }
    expect(new Set(slots.map((s) => s.start.slice(0, 10))).size).toBeGreaterThan(1)
  })

  it('otra inmobiliaria: su inmueble es "inexistente" (404) y la suya no se mezcla', async () => {
    expect((await bot('get-free-slots', { property_id: propB })).status).toBe(404)
    const own = await bot('get-free-slots', { property_id: propB }, { tenant: B })
    expect(own.status).toBe(200)
    expect((own.body.data.slots as unknown[]).length).toBeGreaterThan(0)
  })

  it('El último cupo ofrecido del día (termina al cierre del asesor) se agenda tal cual', async () => {
    // Conv 2 real: «5:00 p. m.» ofrecido y luego «no disponible» (allí cambió el horario entre
    // medias). Aquí, sin cambios, lo que ofrece get-free-slots lo acepta create-appointment.
    const leadId = await lead(A, 'cinco', '+573001010005')
    const r = await bot(
      'get-free-slots',
      { property_id: propFree, date_from: W.fri },
      { lead: leadId },
    )
    const slots = r.body.data.slots as { start: string; end: string }[]
    const friday = slots.filter((s) => s.start.startsWith(W.fri))
    const last = friday.at(-1)
    expect(last).toMatchObject({
      start: `${W.fri}T16:00:00-05:00`,
      end: `${W.fri}T17:00:00-05:00`,
    })
    const booked = await bot(
      'create-appointment',
      { lead_id: leadId, property_id: propFree, scheduled_at: last?.start },
      { lead: leadId },
    )
    expect(booked.status).toBe(201)
  })
})

describe('un cupo, una cita', () => {
  it('dos clientes al mismo cupo a la vez: uno 201 y el otro 409 SLOT_TAKEN con alternativas', async () => {
    const when = at(W.thu, '14:00')
    const create = (k: 'uno' | 'dos') =>
      bot(
        'create-appointment',
        { lead_id: leads[k], property_id: propOwner, scheduled_at: when },
        { lead: leads[k] },
      )
    const [r1, r2] = await Promise.all([create('uno'), create('dos')])
    expect([r1.status, r2.status].sort()).toEqual([201, 409])
    const lost = r1.status === 409 ? r1 : r2
    expect(lost.body).toMatchObject({
      success: false,
      reason: 'slot_taken',
      error: { code: 'SLOT_TAKEN' },
    })
    const alts = lost.body.alternatives as { start: string }[]
    expect(alts.length).toBeGreaterThan(0)
    expect(alts.map((a) => local(a.start))).not.toContain(`${W.thu}T14:00`)
    const won = r1.status === 201 ? r1 : r2
    expect(won.body.data).toMatchObject({ pending_approval: true })
    // En la otra inmobiliaria, la misma hora está libre.
    const other = await bot(
      'create-appointment',
      { lead_id: leads.b, property_id: propB, scheduled_at: when },
      { tenant: B, lead: leads.b },
    )
    expect(other.status).toBe(201)
  })

  it('fuera de la agenda: festivo/anticipación/horario → 409 SLOT_UNAVAILABLE con alternativas', async () => {
    const soon = await bot(
      'create-appointment',
      { lead_id: leads.tres, property_id: propFree, scheduled_at: at(W.mon, '08:00') },
      { lead: leads.tres },
    )
    expect(soon.body).toMatchObject({ reason: 'too_soon', error: { code: 'SLOT_UNAVAILABLE' } })
    const night = await bot(
      'create-appointment',
      { lead_id: leads.tres, property_id: propFree, scheduled_at: at(W.wed, '17:30') },
      { lead: leads.tres },
    )
    expect(night.status).toBe(409)
    expect(night.body.reason).toBe('outside_availability')
    // UTC: 14:00Z = 9:00 en Bogotá → dentro de la agenda del asesor (antes se leía el texto).
    const utc = await bot(
      'create-appointment',
      { lead_id: leads.tres, property_id: propFree, scheduled_at: `${W.wed}T14:00:00Z` },
      { lead: leads.tres },
    )
    expect(utc.status).toBe(201)
  })
})

describe('reprogramar_cita', () => {
  const apptOf = async (key: string) => {
    const [a] = await t.admin<{ id: string }[]>`
      select id from public.appointments where lead_id = ${leads[key] ?? ''} and status <> 'cancelled'`
    return a?.id ?? ''
  }

  it('mueve la misma cita, vuelve a pedir aprobación, avisa al asesor y respeta el tope de 2', async () => {
    const winner = (await apptOf('uno')) ? 'uno' : 'dos'
    const loser = winner === 'uno' ? 'dos' : 'uno'
    const id = await apptOf(winner)
    const first = await bot(
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: at(W.tue, '11:00') },
      { lead: leads[winner] },
    )
    expect(first.status).toBe(200)
    expect(first.body.data).toMatchObject({
      appointment_id: id,
      pending_approval: true,
      rescheduled_count: 1,
      max_reschedules: 2,
    })
    const ev = await t.admin<{ payload: { source: string } }[]>`
      select payload from public.outbox_events where type = 'appointment.rescheduled'
        and payload->>'appointmentId' = ${id}`
    expect(ev[0]?.payload.source).toBe('client')
    // El cupo viejo quedó libre y el nuevo, ocupado.
    const taken = await bot(
      'create-appointment',
      { lead_id: leads[loser], property_id: propOwner, scheduled_at: at(W.tue, '11:00') },
      { lead: leads[loser] },
    )
    expect(taken.body).toMatchObject({ reason: 'slot_taken' })
    // De otro lead: inexistente.
    const foreign = await bot(
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: at(W.nextThu, '14:00') },
      { lead: leads.cuatro },
    )
    expect(foreign.status).toBe(404)
    const second = await bot(
      'reschedule-appointment',
      { scheduled_at: at(W.nextThu, '15:00') },
      { lead: leads[winner] },
    )
    expect(second.body.data).toMatchObject({ appointment_id: id, rescheduled_count: 2 })
    const third = await bot(
      'reschedule-appointment',
      { scheduled_at: at(W.nextThu, '16:00') },
      { lead: leads[winner] },
    )
    expect(third.status).toBe(409)
    expect(third.body).toMatchObject({ reason: 'reschedule_limit', escalated: true })
    const esc = await t.admin<{ n: number }[]>`select count(*)::int as n from public.escalations
      where lead_id = ${leads[winner] ?? ''} and reason_detail like '%reprogramar otra vez%'`
    expect(esc[0]?.n).toBe(1)
    // Aviso interno al asesor (no al cliente: la IA ya le contestó en el chat).
    provider.clear()
    clock.set(new Date(clock.now().getTime() + 60_000))
    await dispatchOutbox(t.deps)
    const texts = provider.sent.filter((s) => s.kind === 'text')
    expect(
      texts.some(
        (s) => s.to === ADVISOR_PHONE && /por el cliente desde el chat/.test(s.text ?? ''),
      ),
    ).toBe(true)
    expect(texts.some((s) => /quedó reprogramada|se movió/.test(s.text ?? ''))).toBe(false)
  })
})

describe('cancelación tardía y NO al recordatorio (avisos internos)', () => {
  it('cancelar con menos de 24 h → tardía: aviso interno al asesor, nada al cliente', async () => {
    const created = await bot(
      'create-appointment',
      { lead_id: leads.cuatro, property_id: propFree, scheduled_at: at(W.mon, '11:00') },
      { lead: leads.cuatro },
    )
    expect(created.status).toBe(201)
    const id = String(created.body.data.appointment_id)
    const cancel = await bot(
      'cancel-appointment',
      { appointment_id: id, reason: 'Me salió un viaje' },
      { lead: leads.cuatro, method: 'PATCH' },
    )
    expect(cancel.body.data).toMatchObject({ status: 'cancelled', late: true })
    const [row] = await t.admin<{ cancelled_by: string; cancelled_late: boolean }[]>`
      select cancelled_by, cancelled_late from public.appointments where id = ${id}`
    expect(row).toEqual({ cancelled_by: 'client', cancelled_late: true })
    provider.clear()
    clock.set(new Date(clock.now().getTime() + 60_000))
    await dispatchOutbox(t.deps)
    const late = provider.sent.filter((s) => /Cancelación tardía/.test(s.text ?? ''))
    expect(late.map((s) => s.to)).toEqual([ADVISOR_PHONE])
    expect(provider.sent.some((s) => s.to === '+573001010004')).toBe(false)
  })

  it('NO al recordatorio (confirmar_asistencia) → sigue agendada y se avisa al asesor (no cancela sola)', async () => {
    const created = await bot(
      'create-appointment',
      { lead_id: leads.cuatro, property_id: propFree, scheduled_at: at(W.mon, '15:00') },
      { lead: leads.cuatro },
    )
    const id = String(created.body.data.appointment_id)
    await t.admin`update public.appointments set client_confirmation = 'pending',
      confirmation_requested_at = ${clock.now().toISOString()} where id = ${id}`
    const r = await bot('confirm-attendance', { response: 'no' }, { lead: leads.cuatro })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({
      appointment_id: id,
      recorded: 'declined',
      offer_rebook: true,
    })
    const [row] = await t.admin<
      { status: string; cancelled_late: boolean; client_confirmation: string }[]
    >`
      select status, cancelled_late, client_confirmation from public.appointments where id = ${id}`
    expect(row).toEqual({
      status: 'scheduled',
      cancelled_late: false,
      client_confirmation: 'declined',
    })
    // Sin «Cancelar la visita si responde NO»: el evento es el aviso al asesor, no la cancelación.
    const events = await t.admin<{ type: string }[]>`
      select type from public.outbox_events where payload->>'appointmentId' = ${id} order by created_at`
    expect(events.map((e) => e.type)).toContain('appointment.client_declined')
    expect(events.map((e) => e.type)).not.toContain('appointment.cancelled')
    const again = await bot(
      'confirm-attendance',
      { appointment_id: id, response: 'no' },
      { lead: leads.cuatro },
    )
    expect(again.body.data).toMatchObject({ already: true })
    expect(
      (
        await bot(
          'confirm-attendance',
          { appointment_id: id, response: 'yes' },
          { lead: leads.uno },
        )
      ).status,
    ).toBe(404)
    await t.admin`update public.appointments set status = 'cancelled' where id = ${id}`
  })
})

describe('El nombre que dio el cliente llega al aviso de la cita', () => {
  it('reemplaza el nombre del perfil antes del aviso y no pisa el que puso el equipo', async () => {
    const [perfil] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name, name_source)
      values (${A}, '+573001010021', 'Ads + IA', 'profile') returning id`
    const [equipo] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name, name_source)
      values (${A}, '+573001010022', 'Laura Pérez', 'agent') returning id`
    const perfilId = perfil?.id ?? ''
    const equipoId = equipo?.id ?? ''
    const one = await bot(
      'create-appointment',
      {
        lead_id: perfilId,
        property_id: propFree,
        scheduled_at: at(W.fri, '10:00'),
        client_name: 'Andrés Pérez Morales',
      },
      { lead: perfilId },
    )
    expect(one.status).toBe(201)
    const two = await bot(
      'create-appointment',
      {
        lead_id: equipoId,
        property_id: propFree,
        scheduled_at: at(W.fri, '12:00'),
        client_name: 'Otro Nombre',
      },
      { lead: equipoId },
    )
    expect(two.status).toBe(201)
    const rows = await t.admin<{ id: string; name: string; name_source: string }[]>`
      select id, name, name_source from public.leads where id in (${perfilId}, ${equipoId})`
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
    expect(byId[perfilId]).toMatchObject({ name: 'Andrés Pérez Morales', name_source: 'client' })
    expect(byId[equipoId]).toMatchObject({ name: 'Laura Pérez', name_source: 'agent' })
    provider.clear()
    clock.set(new Date(clock.now().getTime() + 60_000))
    await dispatchOutbox(t.deps)
    const texts = provider.sent.map((s) => s.template?.fallbackText ?? s.text ?? '').join('\n')
    expect(texts).toContain('Andrés Pérez Morales')
    expect(texts).not.toContain('Ads + IA')
    expect(texts).toContain('Laura Pérez')
  })
})
