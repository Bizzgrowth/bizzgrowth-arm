import {
  type AdvisorAvailability,
  type AppointmentCreateResult,
  type AppointmentItem,
  advisorAvailabilitySchema,
  type FreeSlots,
  freeSlotsSchema,
  slotConflictDetailsSchema,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bogota, businessDay } from '../../support/agenda-time'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'

/*
 * en el panel: cupos libres y reprogramar con la MISMA regla que el asistente, franjas y
 * bloqueos de cada asesor (admin: de cualquiera; asesor: la suya; solo lectura: nada) y
 * aislamiento entre inmobiliarias (recurso ajeno = mismo 404 que inexistente).
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let agentId: string
let reader: Client
let leadA: string
// Días hábiles cercanos (dentro del horizonte de 14 días del reloj real del panel).
const TUE = businessDay(2, (d) => d === 2)
const WED = businessDay(2, (d) => d === 3)
const THU = businessDay(2, (d) => d === 4)
const at = (ymd: string, hhmm: string) => bogota(ymd, hhmm).toISOString()

async function invite(role: 'agent' | 'read_only') {
  const email = `${role}-${uniq()}@${TEST_DOMAIN}`
  const inv = await A.client.post<UserInviteResult>('/v1/users/invite', {
    email,
    fullName: role,
    role,
  })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Usuario123ok',
  })
  const c = new Client(t.app)
  await c.signIn(email, 'Usuario123ok')
  return { client: c, id: inv.body.data.user.id }
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Agenda A ${uniq()}`)
  B = await registerTenant(t.app, `Agenda B ${uniq()}`)
  const ag = await invite('agent')
  agent = ag.client
  agentId = ag.id
  reader = (await invite('read_only')).client
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A.tenantId}, '+573002230001', 'Sofía')
    returning id`
  leadA = l?.id ?? ''
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('franjas y bloqueos del asesor', () => {
  it('admin edita la de un asesor; el asesor solo la suya; solo lectura no tiene agenda', async () => {
    const put = await A.client.call<AdvisorAvailability>(
      'PUT',
      `/v1/team/${agentId}/availability`,
      {
        json: {
          slots: [
            { dayOfWeek: 2, startTime: '09:00', endTime: '12:00' },
            { dayOfWeek: 4, startTime: '14:00', endTime: '18:00' },
          ],
        },
      },
    )
    expect(put.status).toBe(200)
    expect(advisorAvailabilitySchema.parse(put.body.data)).toMatchObject({
      userId: agentId,
      usesTeamHours: false,
    })
    // El asesor ve y cambia la suya por el perfil, pero no la del equipo.
    const mine = await agent.get<AdvisorAvailability>('/v1/profile/availability')
    expect(mine.body.data.slots).toHaveLength(2)
    expect(
      (await agent.call('PUT', `/v1/team/${A.userId}/availability`, { json: { slots: [] } }))
        .status,
    ).toBe(403)
    const cross = await agent.call('PUT', '/v1/profile/availability', {
      json: {
        slots: [
          { dayOfWeek: 2, startTime: '09:00', endTime: '12:00' },
          { dayOfWeek: 2, startTime: '11:00', endTime: '13:00' },
        ],
      },
    })
    expect(cross.status).toBe(400)
    // Solo lectura no agenda visitas: ve su agenda vacía y no la puede cambiar.
    const readerOwn = await reader.get<AdvisorAvailability>('/v1/profile/availability')
    expect(readerOwn.body.data).toMatchObject({ slots: [], blocks: [], usesTeamHours: true })
    expect(
      (await reader.call('PUT', '/v1/profile/availability', { json: { slots: [] } })).status,
    ).toBe(403)
    // Otra inmobiliaria: el asesor de A no existe para B.
    expect((await B.client.get(`/v1/team/${agentId}/availability`)).status).toBe(404)
    const block = await A.client.post<{ id: string }>(`/v1/team/${agentId}/blocks`, {
      startsAt: at(TUE, '09:00'),
      endsAt: at(TUE, '10:30'),
      note: 'Médico',
    })
    expect(block.status).toBe(201)
    expect((await B.client.del(`/v1/team/${agentId}/blocks/${block.body.data.id}`)).status).toBe(
      404,
    )
  })

  it('cupos del panel con la agenda del asesor (bloqueo incluido) y validación de la consulta', async () => {
    const res = await agent.get<FreeSlots>(
      `/v1/appointments/free-slots?assignedTo=${agentId}&dateFrom=${TUE}&limit=6`,
    )
    expect(res.status).toBe(200)
    const data = freeSlotsSchema.parse(res.body.data)
    expect(data).toMatchObject({ timezone: 'America/Bogota', durationMinutes: 60 })
    for (const s of data.slots) {
      const day = s.start.slice(0, 10)
      const hhmm = s.start.slice(11, 16)
      expect([2, 4]).toContain(new Date(`${day}T12:00:00Z`).getUTCDay())
      if (day === TUE) expect(hhmm >= '10:30' && hhmm <= '11:00').toBe(true)
    }
    expect((await reader.get('/v1/appointments/free-slots')).status).toBe(200)
    expect((await agent.get('/v1/appointments/free-slots?limit=999')).status).toBe(400)
  })
})

describe('reprogramar desde el panel', () => {
  it('valida el cupo (409 con alternativas), reinicia la confirmación y solo lectura no puede', async () => {
    const one = await agent.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: leadA,
      scheduledAt: at(THU, '14:00'),
      assignedTo: agentId,
    })
    expect(one.status).toBe(201)
    const [l2] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${A.tenantId}, '+573002230002', 'Iván')
      returning id`
    // Mismo asesor a la misma hora: la base lo impide (409 SLOT_TAKEN con alternativas).
    const clash = await agent.post('/v1/appointments', {
      leadId: l2?.id,
      scheduledAt: at(THU, '14:30'),
      assignedTo: agentId,
    })
    expect(clash.status).toBe(409)
    expect(clash.body.error.code).toBe('SLOT_TAKEN')
    const details = slotConflictDetailsSchema.parse(clash.body.error.details)
    expect(details.alternatives.length).toBeGreaterThan(0)
    await t.admin`update public.appointments set client_confirmation = 'confirmed' where id = ${one.body.data.id}`
    const moved = await agent.post<AppointmentItem>(
      `/v1/appointments/${one.body.data.id}/reschedule`,
      { scheduledAt: at(THU, '16:00'), reason: 'Lo pidió por teléfono' },
    )
    expect(moved.status).toBe(200)
    expect(moved.body.data).toMatchObject({
      rescheduledCount: 1,
      clientConfirmation: 'not_requested',
    })
    const outside = await agent.post(`/v1/appointments/${one.body.data.id}/reschedule`, {
      scheduledAt: at(WED, '10:00'),
    })
    expect(outside.status).toBe(409)
    expect(outside.body.error).toMatchObject({ code: 'SLOT_UNAVAILABLE' })
    expect(
      (
        await reader.post(`/v1/appointments/${one.body.data.id}/reschedule`, {
          scheduledAt: at(THU, '17:00'),
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await B.client.post(`/v1/appointments/${one.body.data.id}/reschedule`, {
          scheduledAt: at(THU, '17:00'),
        })
      ).status,
    ).toBe(404)
  })
})
