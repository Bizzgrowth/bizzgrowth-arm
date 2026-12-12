import {
  type AppointmentCreateResult,
  type AppointmentUnseen,
  appointmentUnseenSchema,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant } from '../../../src/db/tenant'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
} from '../../../src/integrations/testing'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { bogota, businessDay } from '../../support/agenda-time'
import {
  Client,
  cleanupTestData,
  ORIGIN,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'

/*
 * Citas «nuevas» por persona (contador de «Citas» en el menú lateral): conteo por usuario
 * con la vía y quién (Empleado IA, API, equipo), lo propio no cuenta, marcar visto (nunca
 * retrocede), reprogramar y cancelar vuelven a avisar, paridad de roles, RLS de la marca personal,
 * otra inmobiliaria y API keys (mismo 404) y el evento en vivo que hace refrescar el contador.
 */

const SERVICE_KEY = 's'.repeat(40)
const provider = fakeProvider('meta')
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: { client: Client; id: string }
let reader: { client: Client; id: string }
let propA: string
const leads: string[] = []

// Los 4 días hábiles más cercanos desde mañana (dentro del horizonte de 14 días). Antes eran
// «el próximo martes…viernes» desde pasado mañana: con el festivo del 8 de diciembre el martes
// saltaba a 15 días (`beyond_horizon`) según el día en que corriera la prueba.
const DAYS: string[] = []
for (let from = 1; DAYS.length < 4; ) {
  const day = businessDay(from)
  DAYS.push(day)
  from = Math.round((Date.parse(`${day}T12:00:00-05:00`) - Date.now()) / 86_400_000) + 1
}
let slot = 0
/** Un cupo distinto en cada llamada (días hábiles cercanos, 9:00–16:00). */
const nextSlot = () => {
  const i = slot++
  const day = DAYS[i % DAYS.length] ?? ''
  const hour = 9 + Math.floor(i / DAYS.length)
  return bogota(day, `${String(hour).padStart(2, '0')}:00`).toISOString()
}

async function invite(role: 'agent' | 'read_only') {
  const email = `${role}-${uniq()}@${TEST_DOMAIN}`
  const inv = await A.client.post<UserInviteResult>('/v1/users/invite', {
    email,
    fullName: role === 'agent' ? 'Asesora Marta' : 'Lector',
    role,
  })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Usuario123ok',
  })
  const client = new Client(t.app)
  await client.signIn(email, 'Usuario123ok')
  return { client, id: inv.body.data.user.id }
}

async function bot(method: string, path: string, leadId: string, body: Record<string, unknown>) {
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A.tenantId, leadId, conversationId: crypto.randomUUID(), phone: '' },
    t.clock.now(),
  )
  const res = await t.app.request(`/internal/bot/${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': A.tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify({ tenant_id: A.tenantId, ...body }),
  })
  return { status: res.status, body: (await res.json()) as { data: Record<string, unknown> } }
}

async function unseen(c: Client): Promise<AppointmentUnseen> {
  const res = await c.get<AppointmentUnseen>('/v1/appointments/unseen')
  expect(res.status).toBe(200)
  return appointmentUnseenSchema.parse(res.body.data)
}

async function markSeen(c: Client) {
  const u = await unseen(c)
  if (!u.latestAt) return u
  const res = await c.post('/v1/appointments/seen', { upTo: u.latestAt })
  expect(res.status).toBe(200)
  return u
}

async function panelCreate(c: Client, leadId: string) {
  const res = await c.post<AppointmentCreateResult>('/v1/appointments', {
    leadId,
    propertyId: propA,
    scheduledAt: nextSlot(),
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.data.id
}

async function botCreate(leadId: string) {
  const r = await bot('POST', 'create-appointment', leadId, {
    lead_id: leadId,
    property_id: propA,
    scheduled_at: nextSlot(),
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return String(r.body.data.appointment_id)
}

beforeAll(async () => {
  t = await buildTestApp({ provider })
  A = await registerTenant(t.app, `Citas nuevas A ${uniq()}`)
  B = await registerTenant(t.app, `Citas nuevas B ${uniq()}`)
  await connectDefaultChannel(t, A.tenantId, 'meta')
  agent = await invite('agent')
  reader = await invite('read_only')
  for (const userId of [A.userId, agent.id]) {
    for (const d of [1, 2, 3, 4, 5]) {
      await t.admin`insert into public.advisor_availability (tenant_id, user_id, day_of_week, start_time, end_time)
        values (${A.tenantId}, ${userId}, ${d}, '08:00', '18:00')`
    }
  }
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${A.tenantId}, 'Apto Laureles', 'apartment', 'sale', 350000000, 'Medellín', 'Antioquia', '{/media/x/1.jpg}')
    returning id`
  propA = p?.id ?? ''
  for (let i = 0; i < 6; i++) {
    const [l] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name)
      values (${A.tenantId}, ${`+57300777000${i}`}, ${`Cliente ${i}`}) returning id`
    leads.push(l?.id ?? '')
  }
  // Punto de partida: nadie tiene pendientes.
  for (const c of [A.client, agent.client, reader.client]) {
    expect((await unseen(c)).count).toBe(0)
  }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('conteo por persona', () => {
  let byBot = ''
  let byAgent = ''

  it('la del Empleado IA es nueva para todos; la del asesor, para todos menos él', async () => {
    byBot = await botCreate(leads[0] ?? '')
    byAgent = await panelCreate(agent.client, leads[1] ?? '')

    const admin = await unseen(A.client)
    expect(admin.count).toBe(2)
    expect(admin.items.map((i) => i.id)).toEqual([byAgent, byBot])
    expect(admin.items).toEqual([
      expect.objectContaining({
        id: byAgent,
        kind: 'created',
        source: 'staff',
        actor: { id: agent.id, fullName: 'Asesora Marta' },
      }),
      expect.objectContaining({ id: byBot, kind: 'created', source: 'assistant', actor: null }),
    ])
    expect(admin.latestAt).toBe(admin.items[0]?.at)

    // Lo propio no cuenta: el asesor solo ve la del Empleado IA.
    const mine = await unseen(agent.client)
    expect(mine.items.map((i) => i.id)).toEqual([byBot])
    // Solo lectura ve citas: también tiene su contador.
    expect((await unseen(reader.client)).count).toBe(2)
  })

  it('marcar visto deja en 0 solo a quien abrió Citas y la marca nunca retrocede', async () => {
    await markSeen(A.client)
    expect((await unseen(A.client)).count).toBe(0)
    expect((await unseen(reader.client)).count).toBe(2)
    const back = await A.client.post('/v1/appointments/seen', {
      upTo: new Date(Date.now() - 86_400_000).toISOString(),
    })
    expect(back.status).toBe(200)
    expect((await unseen(A.client)).count).toBe(0)
    // Una fecha futura no adelanta la marca más allá de ahora.
    const future = await A.client.post<{ seenAt: string }>('/v1/appointments/seen', {
      upTo: new Date(Date.now() + 86_400_000).toISOString(),
    })
    expect(Date.parse(future.body.data.seenAt)).toBeLessThanOrEqual(Date.now())
    expect((await A.client.post('/v1/appointments/seen', { upTo: 'ayer' })).status).toBe(400)
    expect(
      (await A.client.post('/v1/appointments/seen', { upTo: new Date().toISOString(), x: 1 }))
        .status,
    ).toBe(400)
  })

  it('reprogramar y cancelar vuelven a avisar, con la vía de quien lo hizo', async () => {
    await markSeen(agent.client)
    const moved = await A.client.post(`/v1/appointments/${byAgent}/reschedule`, {
      scheduledAt: nextSlot(),
    })
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    const cancel = await bot('PATCH', 'cancel-appointment', leads[0] ?? '', {
      appointment_id: byBot,
      reason: 'No puede asistir',
    })
    expect(cancel.status).toBe(200)

    const forAgent = await unseen(agent.client)
    expect(forAgent.items).toEqual([
      expect.objectContaining({ id: byBot, kind: 'cancelled', source: 'assistant' }),
      expect.objectContaining({
        id: byAgent,
        kind: 'rescheduled',
        source: 'staff',
        actor: { id: A.userId, fullName: 'Admin Prueba' },
      }),
    ])
    // El admin reprogramó (no cuenta) pero la cancelación del Empleado IA sí.
    expect((await unseen(A.client)).items.map((i) => i.id)).toEqual([byBot])
  })

  it('confirmar o tocar notas no avisa ni borra lo anotado', async () => {
    await markSeen(agent.client)
    const id = await panelCreate(A.client, leads[2] ?? '')
    expect((await A.client.post(`/v1/appointments/${id}/confirm`)).status).toBe(200)
    expect(
      (await A.client.call('PATCH', `/v1/appointments/${id}`, { json: { notes: 'Llevar llaves' } }))
        .status,
    ).toBe(200)
    const u = await unseen(agent.client)
    expect(u.items).toEqual([expect.objectContaining({ id, kind: 'created', source: 'staff' })])
    const [row] = await t.admin<{ kind: string; source: string; user: string }[]>`
      select last_change_kind as kind, last_change_source as source, last_change_user_id as "user"
      from public.appointments where id = ${id}`
    expect(row).toEqual({ kind: 'created', source: 'staff', user: A.userId })
  })

  it('lo que entra con una API key se atribuye a la integración (cuenta también para su creador)', async () => {
    await markSeen(A.client)
    const key = await A.client.post<{ key: string }>('/v1/api-keys', {
      name: `Integración ${uniq()}`,
      scopes: ['write'],
    })
    expect(key.status).toBe(201)
    const res = await t.app.request('/v1/appointments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key.body.data.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId: leads[3], propertyId: propA, scheduledAt: nextSlot() }),
    })
    expect(res.status).toBe(201)
    const { data } = (await res.json()) as { data: { id: string } }
    expect((await unseen(A.client)).items).toEqual([
      expect.objectContaining({
        id: data.id,
        source: 'api',
        actor: expect.objectContaining({ id: A.userId }),
      }),
    ])
    // Las API keys no tienen contador ni marca: mismo 404 que una ruta inexistente.
    for (const [method, path] of [
      ['GET', '/v1/appointments/unseen'],
      ['POST', '/v1/appointments/seen'],
    ] as const) {
      const r = await t.app.request(path, {
        method,
        headers: {
          Authorization: `Bearer ${key.body.data.key}`,
          'Content-Type': 'application/json',
        },
        ...(method === 'POST' ? { body: JSON.stringify({ upTo: new Date().toISOString() }) } : {}),
      })
      expect(r.status).toBe(404)
    }
  })
})

describe('aislamiento', () => {
  it('otra inmobiliaria no cuenta nada de A; sin sesión, 401', async () => {
    expect(await unseen(B.client)).toEqual({ count: 0, latestAt: null, items: [] })
    const anon = await new Client(t.app).get('/v1/appointments/unseen')
    expect(anon.status).toBe(401)
  })

  it('RLS: cada persona solo lee y escribe su propia marca', async () => {
    const ctx = { tenantId: A.tenantId, userId: agent.id, role: 'agent' as const }
    const rows = await withTenant(t.deps.dbs.app, ctx, (tx) =>
      tx.execute<{ user_id: string }>(sql`select user_id from public.appointment_seen`),
    )
    expect([...rows].map((r) => r.user_id)).toEqual([agent.id])
    await expect(
      withTenant(t.deps.dbs.app, ctx, (tx) =>
        tx.execute(sql`insert into public.appointment_seen (user_id, tenant_id, seen_at)
          values (${reader.id}, ${A.tenantId}, now())`),
      ),
    ).rejects.toMatchObject({ cause: expect.objectContaining({ code: '42501' }) })
    const changed = await withTenant(t.deps.dbs.app, ctx, (tx) =>
      tx.execute(
        sql`update public.appointment_seen set seen_at = now() where user_id = ${A.userId}`,
      ),
    )
    expect(changed.count).toBe(0)
    // Desde otra inmobiliaria no se ve ninguna marca de A.
    const fromB = await withTenant(
      t.deps.dbs.app,
      { tenantId: B.tenantId, userId: B.userId, role: 'admin' },
      (tx) =>
        tx.execute(sql`select 1 from public.appointment_seen where tenant_id = ${A.tenantId}`),
    )
    expect(fromB.count).toBe(0)
  })

  it('la API no puede fijar a mano el último cambio (lo anota solo la base)', async () => {
    const [before] = await t.admin<{ at: Date }[]>`
      select last_change_at as at from public.appointments where tenant_id = ${A.tenantId}
      order by last_change_at desc limit 1`
    await withTenant(
      t.deps.dbs.app,
      { tenantId: A.tenantId, userId: A.userId, role: 'admin' },
      (tx) =>
        tx.execute(sql`update public.appointments set last_change_at = now() + interval '1 day',
          last_change_source = 'portal' where tenant_id = ${A.tenantId}`),
    )
    const [after] = await t.admin<{ at: Date; n: number }[]>`
      select max(last_change_at) as at,
        count(*) filter (where last_change_source = 'portal')::int as n
      from public.appointments where tenant_id = ${A.tenantId}`
    expect(after?.at?.getTime()).toBe(before?.at.getTime())
    expect(after?.n).toBe(0)
  })
})

describe('en vivo', () => {
  it('la cita del Empleado IA llega por /v1/events a todos los roles que ven citas', async () => {
    const streams = await Promise.all(
      [A.client, agent.client, reader.client, B.client].map(async (c) => {
        const ac = new AbortController()
        const res = await t.app.request('/v1/events', {
          headers: { Cookie: c.cookie, Origin: ORIGIN },
          signal: ac.signal,
        })
        expect(res.status).toBe(200)
        const reader = (res.body as ReadableStream<Uint8Array>).getReader()
        let text = ''
        const decoder = new TextDecoder()
        const pump = (async () => {
          try {
            for (;;) {
              const { value, done } = await reader.read()
              if (done) break
              text += decoder.decode(value, { stream: true })
            }
          } catch {
            // cancelado
          }
        })()
        return {
          has: (needle: string) => text.includes(needle),
          ready: () => text.includes('event: ready'),
          async close() {
            ac.abort()
            await reader.cancel().catch(() => {})
            await pump
          },
        }
      }),
    )
    const until = async (pred: () => boolean) => {
      for (let i = 0; i < 120 && !pred(); i++) await new Promise((r) => setTimeout(r, 25))
      return pred()
    }
    expect(await until(() => streams.every((s) => s.ready()))).toBe(true)
    const id = await botCreate(leads[4] ?? '')
    const [admin, agentS, readerS, other] = streams
    expect(await until(() => [admin, agentS, readerS].every((s) => s?.has(id)))).toBe(true)
    expect(admin?.has('event: appointment.created')).toBe(true)
    // Otra inmobiliaria no recibe nada de A.
    expect(other?.has(id)).toBe(false)
    // Lo que el contador vuelve a pedir al recibir el evento ya la incluye.
    expect((await unseen(reader.client)).items[0]).toMatchObject({ id, source: 'assistant' })
    await Promise.all(streams.map((s) => s.close()))
  })
})
