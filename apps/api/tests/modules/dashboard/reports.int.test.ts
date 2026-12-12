import { type DashboardReports, dashboardReportsSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * reportes por asesor y período: las cuentas (leads atendidos, citas, tiempo de respuesta),
 * el filtro por período y, sobre todo, quién ve qué (administrador: equipo; asesor: lo suyo;
 * solo lectura: totales; otra inmobiliaria: nada).
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let ana: { client: Client; id: string }
let beto: { client: Client; id: string }
let reader: Client

const MIN = 60_000
const DAY = 86_400_000
const ago = (ms: number) => new Date(Date.now() - ms)
/** Momento de la siembra (para saber qué cae en cada ventana, que depende del día de la corrida). */
let seededAt = 0

async function lead(tenantId: string, name: string) {
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, status, source)
    values (${tenantId}, ${`+57311${Math.floor(1_000_000 + Math.random() * 8_999_999)}`}, ${name}, 'new', 'manual')
    returning id`
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${tenantId}, ${l?.id ?? ''}) returning id`
  return { leadId: l?.id ?? '', conversationId: c?.id ?? '' }
}

/** role: `user` = cliente; `assistant` con `by` = persona del panel; sin `by` = Empleado IA. */
async function say(
  conversationId: string,
  role: 'user' | 'assistant' | 'system',
  at: Date,
  by: string | null = null,
) {
  await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, sender_user_id, created_at)
    values (${A.tenantId}, ${conversationId}, ${role}, 'texto', ${by}, ${at})`
}

async function appointment(
  leadId: string,
  who: string | null,
  scheduledAt: Date,
  createdAt: Date,
  status: string,
) {
  await t.admin`insert into public.appointments (tenant_id, lead_id, scheduled_at, status, assigned_to, created_at)
    values (${A.tenantId}, ${leadId}, ${scheduledAt}, ${status}, ${who}, ${createdAt})`
}

const reports = async (c: Client, period = 'last_7d') => {
  const res = await c.get<DashboardReports>(`/v1/dashboard/reports?period=${period}`)
  expect(res.status).toBe(200)
  return dashboardReportsSchema.parse(res.body.data)
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Reportes A ${uniq()}`)
  B = await registerTenant(t.app, `Reportes B ${uniq()}`)
  ana = await addMember(t, A.client, 'agent', 'Ana Asesora')
  beto = await addMember(t, A.client, 'agent', 'Beto Asesor')
  reader = (await addMember(t, A.client, 'read_only')).client

  seededAt = Date.now()
  // Lead 1: Ana responde en 10 min y luego en 20 min; en medio el Empleado IA responde solo.
  const l1 = await lead(A.tenantId, 'Lead Uno')
  await say(l1.conversationId, 'user', ago(180 * MIN))
  await say(l1.conversationId, 'assistant', ago(170 * MIN), ana.id)
  await say(l1.conversationId, 'user', ago(120 * MIN))
  await say(l1.conversationId, 'assistant', ago(119 * MIN)) // IA: nadie con usuario, no cuenta
  await say(l1.conversationId, 'user', ago(90 * MIN))
  await say(l1.conversationId, 'user', ago(85 * MIN)) // misma racha: cuenta desde el primero
  await say(l1.conversationId, 'system', ago(80 * MIN)) // avisos del sistema no rompen la racha
  await say(l1.conversationId, 'assistant', ago(70 * MIN), ana.id)
  // Lead 2: Beto responde en 30 y en 50 min.
  const l2 = await lead(A.tenantId, 'Lead Dos')
  await say(l2.conversationId, 'user', ago(300 * MIN))
  await say(l2.conversationId, 'assistant', ago(270 * MIN), beto.id)
  await say(l2.conversationId, 'user', ago(100 * MIN))
  await say(l2.conversationId, 'assistant', ago(50 * MIN), beto.id)
  // Una respuesta de hace 20 días: solo entra en 30 días, no en 7.
  const old = await lead(A.tenantId, 'Lead Viejo')
  await say(old.conversationId, 'user', ago(20 * DAY))
  await say(old.conversationId, 'assistant', ago(20 * DAY - 60 * MIN), ana.id)

  // Citas: Ana agenda 2 hoy (una ya realizada ayer), Beto tiene una no asistida y otra sin asesor.
  await appointment(l1.leadId, ana.id, ago(-2 * DAY), ago(1 * DAY), 'scheduled')
  await appointment(l1.leadId, ana.id, ago(1 * DAY), ago(3 * DAY), 'completed')
  await appointment(l2.leadId, beto.id, ago(2 * DAY), ago(40 * DAY), 'no_show')
  await appointment(l2.leadId, null, ago(-3 * DAY), ago(2 * DAY), 'scheduled')
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('administrador: equipo completo', () => {
  it('cuenta por asesor y total: leads, respuestas, citas y mediana de respuesta', async () => {
    const r = await reports(A.client)
    expect(r.visibility).toBe('team')
    expect(r.period).toBe('last_7d')
    const by = Object.fromEntries(r.advisors.map((a) => [a.fullName, a]))
    expect(Object.keys(by).sort()).toEqual(['Ana Asesora', 'Beto Asesor'])
    expect(by['Ana Asesora']).toMatchObject({
      userId: ana.id,
      leadsAttended: 1,
      repliesSent: 2,
      appointmentsScheduled: 2,
      appointmentsCompleted: 1,
      appointmentsNoShow: 0,
      responseCount: 2,
      medianResponseMinutes: 15, // 10 y 20 min (la segunda racha cuenta desde las -90 min)
    })
    expect(by['Beto Asesor']).toMatchObject({
      leadsAttended: 1,
      repliesSent: 2,
      appointmentsScheduled: 0, // su cita se creó hace 40 días
      appointmentsNoShow: 1,
      responseCount: 2,
      medianResponseMinutes: 40, // 30 y 50 min
    })
    expect(r.totals).toMatchObject({
      leadsAttended: 2,
      repliesSent: 4,
      appointmentsScheduled: 3, // incluye la cita sin asesor
      appointmentsCompleted: 1,
      appointmentsNoShow: 1,
      responseCount: 4,
      medianResponseMinutes: 25,
    })
    // Quien tuvo más leads atendidos va primero; el administrador sin actividad no aparece.
    expect(r.advisors.map((a) => a.fullName)).toEqual(['Ana Asesora', 'Beto Asesor'])
  })

  it('el período cambia las cuentas: 30 días suma la respuesta vieja de Ana', async () => {
    const r = await reports(A.client, 'last_30d')
    const a = r.advisors.find((x) => x.userId === ana.id)
    expect(a).toMatchObject({ leadsAttended: 2, repliesSent: 3, responseCount: 3 })
    expect(a?.medianResponseMinutes).toBe(20) // 10, 20 y 60
    expect(r.totals.leadsAttended).toBe(3)
    expect(Date.parse(r.to)).toBeGreaterThan(Date.parse(r.from))
  })

  it('mes pasado: ventana cerrada en el mes anterior y sin los datos de hoy', async () => {
    const r = await reports(A.client, 'last_month')
    expect(r.period).toBe('last_month')
    expect(Date.parse(r.to)).toBeLessThanOrEqual(Date.now())
    // Lo sembrado que cae en el mes anterior depende del día en que corre la prueba (la respuesta
    // de hace 20 días cae en él durante los primeros días del mes): se cuenta contra la ventana.
    const from = Date.parse(r.from)
    const to = Date.parse(r.to)
    const inWindow = (msAgo: number) => {
      const at = seededAt - msAgo
      return at >= from && at < to
    }
    const anaReplies = [170 * MIN, 70 * MIN, 20 * DAY - 60 * MIN].filter(inWindow).length
    const betoReplies = [270 * MIN, 50 * MIN].filter(inWindow).length
    expect(r.totals.repliesSent).toBe(anaReplies + betoReplies)
    expect(r.advisors.find((a) => a.userId === ana.id)?.repliesSent ?? 0).toBe(anaReplies)
    expect(r.advisors.find((a) => a.userId === beto.id)?.repliesSent ?? 0).toBe(betoReplies)
    // Nada de hoy entra en el mes pasado: la ventana cierra antes de la última respuesta sembrada.
    expect(inWindow(50 * MIN)).toBe(false)
    // La ventana es el mes calendario anterior completo (de 28 a 31 días, en la zona del tenant).
    const days = (Date.parse(r.to) - Date.parse(r.from)) / DAY
    expect(days).toBeGreaterThanOrEqual(27.9)
    expect(days).toBeLessThanOrEqual(31.1)
  })
})

describe('quién ve qué', () => {
  it('el asesor ve SOLO sus cifras y los totales del equipo', async () => {
    const r = await reports(ana.client)
    expect(r.visibility).toBe('own')
    expect(r.advisors.map((a) => a.userId)).toEqual([ana.id])
    expect(JSON.stringify(r)).not.toContain('Beto')
    expect(r.totals.leadsAttended).toBe(2)
    const b = await reports(beto.client)
    expect(b.advisors.map((a) => a.userId)).toEqual([beto.id])
  })

  it('solo lectura ve únicamente los totales (ningún asesor por nombre)', async () => {
    const r = await reports(reader)
    expect(r.visibility).toBe('totals')
    expect(r.advisors).toEqual([])
    expect(JSON.stringify(r)).not.toContain('Ana')
    expect(r.totals.repliesSent).toBe(4)
  })

  it('otra inmobiliaria no ve nada de esta; el período inválido es 400', async () => {
    const r = await reports(B.client)
    expect(r.totals).toMatchObject({ leadsAttended: 0, repliesSent: 0, appointmentsScheduled: 0 })
    expect(r.advisors).toEqual([])
    expect((await A.client.get('/v1/dashboard/reports?period=ayer')).status).toBe(400)
  })
})
