import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp, testClock } from '../../../src/integrations/testing'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { bogota, businessWeek } from '../../support/agenda-time'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * (P3 de docs/proceso/QA-EMPLEADO-IA.md) — el cliente pide «el miércoles a las 10» y la IA
 * decía «a esa hora no hay cupo» porque `get-free-slots` devuelve solo una MUESTRA y esa hora no
 * salía en ella. Ahora `at` verifica ESA hora con el mismo cálculo de `create-appointment`
 * (`decideSlot`): lo que dice libre se agenda; lo que dice ocupado, `create-appointment` también
 * lo rechaza con el mismo motivo y alternativas. Reloj fijo: lunes 7:00 de una semana hábil.
 */

const SERVICE_KEY = 's'.repeat(40)
const W = businessWeek(3)
const clock = testClock(bogota(W.mon, '07:00'))

let t: TestApp
let A: string
let B: string
let advisor: string
let prop: string
let propB: string
let seq = 0

const turnOf = (leadId: string) =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A, leadId, conversationId: crypto.randomUUID(), phone: '' },
    clock.now(),
  )

interface Requested {
  start: string
  label: string
  available: boolean
  reason?: string
  message?: string
  alternatives?: { start: string }[]
}

async function bot(path: string, body: Record<string, unknown>, lead?: string, tenant = A) {
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': tenant,
      ...(lead ? { 'X-Bot-Turn': turnOf(lead) } : {}),
    },
    body: JSON.stringify({ tenant_id: tenant, ...body }),
  })
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown> & {
      data: Record<string, unknown> & { requested?: Requested; slots?: { start: string }[] }
      reason?: string
    },
  }
}

async function newLead() {
  seq++
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name)
    values (${A}, ${`+5730020000${String(seq).padStart(2, '0')}`}, ${`Cliente ${seq}`}) returning id`
  return l?.id ?? ''
}

const ask = (at: string, propertyId = prop) =>
  bot('get-free-slots', { property_id: propertyId, at })

beforeAll(async () => {
  t = await buildTestApp({ clock })
  const a = await registerTenant(t.app)
  A = a.tenantId
  advisor = a.userId
  B = (await registerTenant(t.app)).tenantId
  const insertProp = async (tenant: string) => {
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
      values (${tenant}, 'Apto 204 Torre Arrayanes', 'apartment', 'sale', 350000000, 'Chía', 'Cundinamarca', ${['/media/x/1.jpg']})
      returning id`
    return p?.id ?? ''
  }
  prop = await insertProp(A)
  propB = await insertProp(B)
  for (const d of [1, 2, 3, 4, 5]) {
    await t.admin`insert into public.advisor_availability (tenant_id, user_id, day_of_week, start_time, end_time)
      values (${A}, ${advisor}, ${d}, '08:00', '17:00')`
  }
  await t.admin`insert into public.advisor_blocks (tenant_id, user_id, starts_at, ends_at, note)
    values (${A}, ${advisor}, ${bogota(W.tue, '10:00').toISOString()}, ${bogota(W.tue, '11:00').toISOString()}, 'Reunión')`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('get-free-slots con `at` (consultar_disponibilidad(hora=…))', () => {
  it('una hora libre que NO salió en la muestra se reporta libre y se agenda tal cual', async () => {
    const sample = await bot('get-free-slots', { property_id: prop })
    const offered = (sample.body.data.slots ?? []).map((s) => s.start)
    const wanted = `${W.wed}T15:30:00-05:00`
    expect(offered).not.toContain(wanted) // la muestra no lo trae: antes la IA lo daba por ocupado
    const r = await ask(wanted)
    expect(r.status).toBe(200)
    expect(r.body.data.requested).toMatchObject({ start: wanted, available: true })
    expect(r.body.data.requested?.label).toMatch(/3:30/)
    const lead = await newLead()
    const booked = await bot(
      'create-appointment',
      { lead_id: lead, property_id: prop, scheduled_at: wanted },
      lead,
    )
    expect(booked.status).toBe(201)
    // Ya tomada: ahora la misma pregunta dice que no y trae alternativas.
    const again = await ask(wanted)
    expect(again.body.data.requested).toMatchObject({ available: false, reason: 'slot_taken' })
    expect(again.body.data.requested?.alternatives?.length).toBeGreaterThan(0)
  })

  it('ocupada (bloqueo del asesor) → no, con motivo y alternativas; create-appointment dice lo mismo', async () => {
    const wanted = `${W.tue}T10:00:00-05:00`
    const r = await ask(wanted)
    const req = r.body.data.requested
    expect(req?.available).toBe(false)
    expect(req?.message).toBeTruthy()
    const alternatives = req?.alternatives?.map((s) => s.start) ?? []
    expect(alternatives.length).toBeGreaterThan(0)
    expect(alternatives).not.toContain(wanted)
    const lead = await newLead()
    const create = await bot(
      'create-appointment',
      { lead_id: lead, property_id: prop, scheduled_at: wanted },
      lead,
    )
    expect(create.status).toBe(409)
    expect(create.body.reason).toBe(req?.reason)
  })

  it('a lo largo del jueves (bordes incluidos): «libre» ⇔ create-appointment la acepta', async () => {
    for (const hhmm of ['07:30', '08:00', '12:00', '16:00', '16:30', '17:00']) {
      const wanted = `${W.thu}T${hhmm}:00-05:00`
      const free = (await ask(wanted)).body.data.requested?.available
      const lead = await newLead()
      const create = await bot(
        'create-appointment',
        { lead_id: lead, property_id: prop, scheduled_at: wanted },
        lead,
      )
      expect(create.status === 201, hhmm).toBe(free)
      if (create.status === 201) {
        await t.admin`delete from public.appointments where lead_id = ${lead}`
      }
    }
  })

  it('sin zona horaria se entiende en la hora de la inmobiliaria; domingo → no', async () => {
    const local = await ask(`${W.wed}T09:00`)
    expect(local.body.data.requested).toMatchObject({
      start: `${W.wed}T09:00:00-05:00`,
      available: true,
    })
    const sunday = new Date(Date.parse(`${W.mon}T12:00:00Z`) - 86_400_000)
      .toISOString()
      .slice(0, 10)
    const r = await ask(`${sunday}T10:00:00-05:00`)
    expect(r.body.data.requested?.available).toBe(false)
  })

  it('entrada validada; otra inmobiliaria → 404', async () => {
    for (const bad of ['mañana a las 3', '2026-13-40T99:99', `${W.wed} 10:00`, 'x'.repeat(40)]) {
      expect((await ask(bad)).status, bad).toBe(400)
    }
    expect((await ask(`${W.wed}T09:00`, propB)).status).toBe(404)
  })
})
