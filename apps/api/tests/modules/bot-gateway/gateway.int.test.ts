import { createHash, randomUUID } from 'node:crypto'
import { colombianHolidays } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { cleanupTestData, registerTenant } from '../../support/int-app'

const SERVICE_KEY = 's'.repeat(40)
let t: TestApp
let A: string
let B: string
let leadA: string
let leadB: string
let propFree: string
let propApproval: string
let propB: string
/** Sesión del panel (admin) de A: para ver cómo queda la lista de Propiedades. */
let panelA: Awaited<ReturnType<typeof registerTenant>>['client']
const provider = fakeProvider('meta')

/**
 * Próxima fecha (≥ 2 días) del día de la semana indicado a la hora local dada, offset -05:00,
 * que NO sea festivo en Colombia (la agenda cierra los festivos por defecto).
 */
function nextLocal(dow: number, hhmm: string): string {
  // Desde mañana (no pasado mañana): con un festivo en el día buscado (8 de diciembre) la fecha
  // saltaba 7 días más y quedaba fuera de los 14 de la agenda (`beyond_horizon`) según el día.
  const d = new Date(Date.now() + 86_400_000)
  const holiday = (x: Date) =>
    colombianHolidays(x.getUTCFullYear()).includes(x.toISOString().slice(0, 10))
  while (d.getUTCDay() !== dow || holiday(d)) d.setUTCDate(d.getUTCDate() + 1)
  return `${d.toISOString().slice(0, 10)}T${hhmm}:00-05:00`
}

/** Turno firmado como lo firma el pipeline (SEC-27: obligatorio en las rutas de leads y citas). */
const turnOf = (tenantId: string, leadId: string, phone = '') =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId, leadId, conversationId: randomUUID(), phone },
    new Date(),
  )

/**
 * Por defecto, con el tenant A viaja el turno del "Lead A" (como en un turno real del pipeline).
 * `turn: null` lo quita; las pruebas sin turno están en `turn-required.int.test.ts`.
 */
async function call(
  path: string,
  opts: {
    method?: string
    body?: unknown
    tenant?: string | null
    key?: string
    turn?: string | null
  } = {},
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const key = opts.key ?? SERVICE_KEY
  if (key) headers.Authorization = `Bearer ${key}`
  const tenant = opts.tenant === undefined ? A : opts.tenant
  if (tenant) headers['X-Tenant-Id'] = tenant
  const turn =
    opts.turn === undefined ? (tenant === A ? turnOf(A, leadA, '+573001230001') : null) : opts.turn
  if (turn) headers['X-Bot-Turn'] = turn
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown> & { data: Record<string, unknown> },
  }
}

beforeAll(async () => {
  t = await buildTestApp({ provider })
  const regA = await registerTenant(t.app)
  A = regA.tenantId
  panelA = regA.client
  B = (await registerTenant(t.app)).tenantId
  await connectDefaultChannel(t, A, 'meta')
  await t.admin`update public.users set phone = '+573009990001' where tenant_id = ${A}`
  const [owner] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, requires_visit_approval)
    values (${A}, 'Dueña Aprobación', '+573004440001', true) returning id`
  await t.admin`insert into public.owner_availability (owner_id, tenant_id, day_of_week, start_time, end_time)
    values (${owner?.id ?? ''}, ${A}, 1, '09:00', '12:00')`
  const ins = async (tenant: string, title: string, ownerId: string | null, city = 'Medellín') => {
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, owner_id, images)
      values (${tenant}, ${title}, 'apartment', 'sale', 350000000, ${city}, 'Antioquia', ${ownerId}, ${['/media/x/1.jpg']}) returning id`
    return p?.id ?? ''
  }
  propFree = await ins(A, 'Apartamento Laureles', null)
  propApproval = await ins(A, 'Casa Envigado', owner?.id ?? null)
  propB = await ins(B, 'Casa Barranquilla', null, 'Barranquilla')
  const [la] = await t.admin<
    { id: string }[]
  >`insert into public.leads (tenant_id, phone, name) values (${A}, '+573001230001', 'Lead A') returning id`
  const [lb] = await t.admin<
    { id: string }[]
  >`insert into public.leads (tenant_id, phone, name) values (${B}, '+573001230002', 'Lead B') returning id`
  leadA = la?.id ?? ''
  leadB = lb?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('autenticación del bot-gateway', () => {
  it('sin credencial 401; clave inválida 401; sin X-Tenant-Id 400; tenant inexistente 401', async () => {
    expect((await call('search-properties', { body: { tenant_id: A }, key: '' })).status).toBe(401)
    expect(
      (await call('search-properties', { body: { tenant_id: A }, key: 'x'.repeat(40) })).status,
    ).toBe(401)
    expect((await call('search-properties', { body: { tenant_id: A }, tenant: null })).status).toBe(
      400,
    )
    const ghost = '00000000-0000-4000-8000-000000000000'
    expect(
      (await call('search-properties', { body: { tenant_id: ghost }, tenant: ghost })).status,
    ).toBe(401)
  })

  it('tenant_id del cuerpo distinto al de la cabecera → 403 TENANT_MISMATCH', async () => {
    const r = await call('search-properties', { body: { tenant_id: B } })
    // 403 genérico: no se revela que el tenant existe ni que la credencial es de otro.
    expect(r.status).toBe(403)
    expect(r.body).toEqual({
      success: false,
      error: { code: 'FORBIDDEN', message: 'No tienes permiso para esta acción' },
    })
  })

  it('SEC-05: una API key de inmobiliaria NO entra (mismo 401 genérico que una clave inventada)', async () => {
    // Formato real de las claves (`imb_` + 64 hex), activas y con todos los alcances. Antes de
    // SEC-05 la de escritura respondía 200 y la de lectura leía contexto y citas sin redactar.
    const write = `imb_${'a1'.repeat(32)}`
    const read = `imb_${'b2'.repeat(32)}`
    const h = (k: string) => createHash('sha256').update(k).digest('hex')
    await t.admin`insert into public.api_keys (tenant_id, name, key_hash, key_prefix, scopes)
      values (${A}, 'escritura', ${h(write)}, ${write.slice(4, 12)}, ${['read', 'write']}),
             (${A}, 'lectura', ${h(read)}, ${read.slice(4, 12)}, ${['read']})`
    const invented = await call('search-properties', {
      body: { tenant_id: A },
      key: `imb_${'d4'.repeat(32)}`,
    })
    expect(invented.status).toBe(401)
    const attempts = [
      call('search-properties', { body: { tenant_id: A }, key: write, tenant: null }),
      call('search-properties', { body: { tenant_id: A }, key: write }),
      call('search-properties', { body: { tenant_id: A }, key: write, tenant: B }),
      call(`get-appointments?tenant_id=${A}`, { key: read }),
      call(`get-lead-context?tenant_id=${A}&phone=%2B573001230001`, { key: read }),
      call(`get-tenant-config?tenant_id=${A}`, { key: read, tenant: null }),
    ]
    for (const r of await Promise.all(attempts)) {
      expect(r.status).toBe(401)
      expect(r.body).toEqual(invented.body)
    }
    // Ni siquiera la cabecera de tenant cambia la respuesta (inexistente o ajeno): mismo 401.
    const ghost = '00000000-0000-4000-8000-000000000000'
    expect((await call('search-properties', { body: {}, key: write, tenant: ghost })).body).toEqual(
      invented.body,
    )
    const [used] = await t.admin<{ last_used_at: Date | null }[]>`
      select max(last_used_at) as last_used_at from public.api_keys where tenant_id = ${A}`
    expect(used?.last_used_at ?? null).toBeNull()
  })

  it('tenant inexistente con la clave de servicio: el mismo 401 que una credencial inválida', async () => {
    const ghost = '00000000-0000-4000-8000-000000000000'
    const bad = await call('search-properties', { body: {}, key: 'x'.repeat(40) })
    const r = await call('search-properties', { body: { tenant_id: ghost }, tenant: ghost })
    expect(r.status).toBe(401)
    expect(r.body).toEqual(bad.body)
  })
})

describe('contratos B.1–B.10', () => {
  it('B.1 search-properties: solo activas del tenant, campos del contrato, has_more', async () => {
    const r = await call('search-properties', {
      body: { tenant_id: A, filters: { city: 'medellin' }, limit: 1 },
    })
    expect(r.status).toBe(200)
    const props = r.body.data.properties as Record<string, unknown>[]
    expect(props).toHaveLength(1)
    expect(Object.keys(props[0] ?? {})).toEqual(
      expect.arrayContaining([
        'id',
        'title',
        'price',
        'rent_price',
        'images',
        'videos',
        'property_code',
        'admin_fee',
        'currency',
      ]),
    )
    expect((props[0]?.images as string[] | undefined)?.[0]).toMatch(/^http/)
    expect(r.body.data.total).toBe(2)
    expect(r.body.data.has_more).toBe(true)
    const all = await call('search-properties', { body: { tenant_id: A, limit: 20 } })
    expect((all.body.data.properties as { id: string }[]).map((p) => p.id)).not.toContain(propB)
  })

  it('B.1 search-properties: con show_prices = false el listado tampoco trae precios (garantía N4)', async () => {
    await t.admin`update public.tenants set public_settings = public_settings || '{"show_prices": false}'::jsonb where id = ${A}`
    try {
      const r = await call('search-properties', { body: { tenant_id: A, limit: 20 } })
      const props = r.body.data.properties as Record<string, unknown>[]
      expect(props.length).toBeGreaterThan(0)
      for (const p of props) {
        expect([p.price, p.rent_price, p.admin_fee]).toEqual([null, null, null])
      }
    } finally {
      await t.admin`update public.tenants set public_settings = public_settings - 'show_prices' where id = ${A}`
    }
  })

  it('B.3 update-lead: el lead del turno, fusiona preferencias y agrega notas', async () => {
    // SEC-27: el pipeline crea el lead antes de llamar al agente; la pasarela ya no hace upsert.
    const [nuevo] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${A}, '+573005550123', 'Nuevo')
      returning id`
    const id = nuevo?.id ?? ''
    const turn = turnOf(A, id, '+573005550123')
    const created = await call('update-lead', {
      body: {
        tenant_id: A,
        phone: '+573005550123',
        name: 'Nuevo',
        preferences: { zones: ['Laureles'] },
      },
      turn,
    })
    expect(created.status).toBe(200)
    expect(created.body.data).toMatchObject({ is_new: false, lead_id: id })
    const updated = await call('update-lead', {
      body: {
        tenant_id: A,
        lead_id: id,
        preferences: { city: 'Medellín' },
        notes: 'Quiere visitar',
        status: 'interested',
      },
      turn,
    })
    expect(updated.body.data).toMatchObject({ is_new: false, lead_id: id })
    expect((updated.body.data.lead as { preferences: unknown }).preferences).toEqual({
      zones: ['Laureles'],
      city: 'Medellín',
    })
    await call('update-lead', {
      body: { tenant_id: A, phone: '+573005550123', notes: 'Segunda nota' },
      turn,
    })
    const [row] = await t.admin<
      { notes: string }[]
    >`select notes from public.leads where id = ${id}`
    expect(row?.notes).toMatch(/Quiere visitar[\s\S]*Segunda nota/)
  })

  it('B.4 log-property-views: 201 y tolera duplicados; ignora propiedades de otro tenant', async () => {
    const viewsOf = async () => {
      const [row] = await t.admin<{ v: number }[]>`
        select view_count as v from public.properties where id = ${propFree}`
      return row?.v ?? -1
    }
    const viewsBefore = await viewsOf()
    const first = await call('log-property-views', {
      body: { tenant_id: A, lead_id: leadA, property_ids: [propFree, propB] },
    })
    expect(first.status).toBe(201)
    expect(first.body.data.count).toBe(1)
    const again = await call('log-property-views', {
      body: { tenant_id: A, lead_id: leadA, property_ids: [propFree] },
    })
    expect(again.body.data.count).toBe(0)
    // lo mostrado por el asistente NO es una visita del portal; el panel lo cuenta aparte
    // (una vez por lead, aunque se registre dos veces).
    expect(await viewsOf()).toBe(viewsBefore)
    const list = await panelA.get<{ items: { id: string; assistantShownCount: number }[] }>(
      '/v1/properties?pageSize=100',
    )
    expect(list.body.data.items.find((p) => p.id === propFree)?.assistantShownCount).toBe(1)
  })

  it('B.6 get-owner-availability', async () => {
    const free = await call('get-owner-availability', {
      body: { tenant_id: A, property_id: propFree },
    })
    expect(free.body.data).toEqual({ requires_approval: false })
    const appr = await call('get-owner-availability', {
      body: { tenant_id: A, property_id: propApproval },
    })
    expect(appr.body.data).toEqual({
      requires_approval: true,
      owner_name: 'Dueña Aprobación',
      slots: [{ day: 'Lunes', day_of_week: 1, start: '09:00', end: '12:00' }],
    })
    expect(
      (await call('get-owner-availability', { body: { tenant_id: A, property_id: propB } })).status,
    ).toBe(404)
  })

  it('B.5 create-appointment: 201, dedup 200, 409 con available_slots, pending_approval, 400 pasado, 404', async () => {
    const at = nextLocal(3, '15:00')
    const created = await call('create-appointment', {
      body: { tenant_id: A, lead_id: leadA, property_id: propFree, scheduled_at: at },
    })
    expect(created.status).toBe(201)
    expect(created.body.data).toMatchObject({
      pending_approval: false,
      appointment: { status: 'scheduled', lead: { id: leadA } },
    })
    expect((created.body.data.appointment as { advisor: unknown }).advisor).not.toBeNull()

    const dup = await call('create-appointment', {
      body: { tenant_id: A, lead_id: leadA, property_id: propFree, scheduled_at: at },
    })
    expect(dup.status).toBe(200)
    expect(dup.body.data).toMatchObject({
      deduplicated: true,
      appointment_id: created.body.data.appointment_id,
    })

    const outside = await call('create-appointment', {
      body: {
        tenant_id: A,
        lead_id: leadA,
        property_id: propApproval,
        scheduled_at: nextLocal(2, '15:00'),
      },
    })
    // fuera de la franja del propietario → 409 SLOT_UNAVAILABLE con alternativas reales
    // (lunes 9:00–11:00, para que la visita de 60 min termine antes de las 12:00) y las franjas
    // del propietario en el formato heredado.
    expect(outside.status).toBe(409)
    expect(outside.body).toMatchObject({
      success: false,
      reason: 'outside_availability',
      error: { code: 'SLOT_UNAVAILABLE' },
      requires_approval: true,
      available_slots: [{ day: 'Lunes', day_of_week: 1, start: '09:00', end: '12:00' }],
    })
    const alternatives = outside.body.alternatives as { start: string; label: string }[]
    expect(alternatives.length).toBeGreaterThan(0)
    for (const a of alternatives) {
      expect(new Date(a.start).getUTCDay()).toBe(1)
      expect(a.start.slice(11, 16) >= '09:00' && a.start.slice(11, 16) <= '11:00').toBe(true)
      expect(a.start.endsWith('-05:00')).toBe(true)
      expect(a.label).toMatch(/lunes/)
    }

    const inside = await call('create-appointment', {
      body: {
        tenant_id: A,
        lead_id: leadA,
        property_id: propApproval,
        scheduled_at: nextLocal(1, '10:30'),
      },
    })
    expect(inside.status).toBe(201)
    expect(inside.body.data).toMatchObject({
      pending_approval: true,
      appointment: { status: 'pending_approval' },
    })

    const past = await call('create-appointment', {
      body: { tenant_id: A, lead_id: leadA, scheduled_at: '2020-01-01T10:00:00-05:00' },
    })
    expect(past.status).toBe(400)
    expect(
      // Turno (firmado) con el lead de OTRO tenant: RLS lo hace inexistente.
      (
        await call('create-appointment', {
          body: { tenant_id: A, lead_id: leadB, scheduled_at: at },
          turn: turnOf(A, leadB),
        })
      ).status,
    ).toBe(404)

    const events = await t.admin<{ type: string }[]>`
      select type from public.outbox_events where tenant_id = ${A} and type = 'appointment.created'`
    expect(events).toHaveLength(2)
  })

  it('B.10 notify-appointment: asesor (cita_agendada) y propietario con botones; idempotente', async () => {
    const [appt] = await t.admin<{ id: string }[]>`
      select id from public.appointments where tenant_id = ${A} and status = 'pending_approval' limit 1`
    provider.clear()
    const r = await call('notify-appointment', { body: { tenant_id: A, appointment_id: appt?.id } })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ whatsapp_sent: true, owner_notified: true })
    const names = provider.sent.map((s) => s.template?.name)
    expect(names).toEqual(['cita_agendada', 'cita_visita_propietario'])
    expect(provider.sent[1]?.template?.buttons?.[0]?.payload).toBe(`confirm:${appt?.id}`)
    provider.clear()
    await call('notify-appointment', { body: { tenant_id: A, appointment_id: appt?.id } })
    expect(provider.sent).toHaveLength(0)
    const logs = await t.admin<{ status: string; channel: string }[]>`
      select status, channel from public.notification_logs where related_id = ${appt?.id ?? ''}`
    expect(logs.every((l) => l.status === 'sent' && l.channel === 'meta_whatsapp')).toBe(true)
    expect(
      (
        await call('notify-appointment', {
          body: { tenant_id: A, appointment_id: '00000000-0000-4000-8000-000000000001' },
        })
      ).status,
    ).toBe(404)
  })

  it('B.7 create-escalation: 201, dedup 200 (history), 404 lead de otro tenant', async () => {
    const body = {
      tenant_id: A,
      lead_id: leadA,
      reason: 'negotiation',
      priority: 'normal',
      reason_detail: 'Quiere descuento',
    }
    const first = await call('create-escalation', { body })
    expect(first.status).toBe(201)
    expect(first.body.data).toMatchObject({
      escalation: { reason: 'negotiation', status: 'open', origin: 'automatic' },
    })
    expect(String(first.body.data.ticket_number)).toMatch(/^ESC-/)
    const second = await call('create-escalation', { body: { ...body, priority: 'high' } })
    expect(second.status).toBe(200)
    expect(second.body).toMatchObject({
      success: true,
      action: 'updated',
      deduplicated: true,
      source: 'pre_check',
      data: { escalation_id: first.body.data.escalation_id, history_count: 1 },
    })
    const [esc] = await t.admin<
      { priority: string }[]
    >`select priority from public.escalations where id = ${String(first.body.data.escalation_id)}`
    expect(esc?.priority).toBe('high')
    const other = { body: { ...body, lead_id: leadB }, turn: turnOf(A, leadB) }
    expect((await call('create-escalation', other)).status).toBe(404)
    expect((await call('create-escalation', { body: { ...body, reason: 'x' } })).status).toBe(400)
  })

  it('complex_question es informativa (no pausa ni marca escalado); user_request sí traspasa', async () => {
    const [conv] = await t.admin<{ id: string }[]>`
      insert into public.conversations (tenant_id, lead_id) values (${A}, ${leadA}) returning id`
    const info = await call('create-escalation', {
      body: {
        tenant_id: A,
        lead_id: leadA,
        reason: 'complex_question',
        reason_detail: 'Las fichas no traen número de habitaciones',
      },
    })
    expect(info.status).toBe(201)
    expect(info.body.data).toMatchObject({ paused: false })
    const [after] = await t.admin<{ status: string; bot_paused: boolean }[]>`
      select status, bot_paused from public.conversations where id = ${conv?.id ?? ''}`
    expect(after).toMatchObject({ status: 'active', bot_paused: false })
    const handoff = await call('create-escalation', {
      body: {
        tenant_id: A,
        lead_id: leadA,
        reason: 'user_request',
        reason_detail: 'Quiere hablar con una persona',
      },
    })
    expect(handoff.body.data).toMatchObject({ paused: true })
    const [held] = await t.admin<{ status: string; bot_paused: boolean }[]>`
      select status, bot_paused from public.conversations where id = ${conv?.id ?? ''}`
    expect(held).toMatchObject({ status: 'escalated', bot_paused: true })
  })

  it('B.8 get-appointments y B.9 cancel-appointment (idempotente, 409 completada, 404)', async () => {
    const list = await call(`get-appointments?tenant_id=${A}&lead_id=${leadA}`)
    const appts = list.body.data.appointments as {
      id: string
      status: string
      lead: { id: string }
    }[]
    expect(appts.length).toBeGreaterThanOrEqual(2)
    expect(appts.every((a) => a.lead.id === leadA)).toBe(true)
    const target = appts[0]?.id
    const cancel = await call('cancel-appointment', {
      method: 'PATCH',
      body: { tenant_id: A, appointment_id: target, reason: 'viaje' },
    })
    expect(cancel.status).toBe(200)
    expect(cancel.body.data).toMatchObject({ appointment_id: target, status: 'cancelled' })
    const again = await call('cancel-appointment', {
      method: 'PATCH',
      body: { tenant_id: A, appointment_id: target },
    })
    expect(again.body.data).toMatchObject({ deduplicated: true })
    const [n] = await t.admin<
      { notes: string }[]
    >`select notes from public.appointments where id = ${target ?? ''}`
    expect(n?.notes).toContain('Cancelada por cliente: viaje')
    const [done] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, scheduled_at, status) values (${A}, ${leadA}, now() - interval '1 day', 'completed') returning id`
    expect(
      (
        await call('cancel-appointment', {
          method: 'PATCH',
          body: { tenant_id: A, appointment_id: done?.id },
        })
      ).status,
    ).toBe(409)
    const [other] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, scheduled_at) values (${B}, ${leadB}, now() + interval '3 days') returning id`
    expect(
      (
        await call('cancel-appointment', {
          method: 'PATCH',
          body: { tenant_id: A, appointment_id: other?.id },
        })
      ).status,
    ).toBe(404)
  })

  it('B.2 get-lead-context y get-tenant-config (sin secretos)', async () => {
    const ctx = await call(
      `get-lead-context?tenant_id=${A}&phone=${encodeURIComponent('+573001230001')}`,
    )
    expect(ctx.status).toBe(200)
    expect(ctx.body.data).toMatchObject({ lead: { id: leadA }, bot_enabled: true })
    const cfg = await call('get-tenant-config', { body: { tenant_id: A } })
    expect(cfg.body.data).toMatchObject({ id: A, bot_enabled: true })
    expect(JSON.stringify(cfg.body)).not.toMatch(/credential|secret|token/i)
  })
})

describe('consulta_disponibilidad automática', () => {
  let propNoSlots: string
  let ownerNoSlots: string

  beforeAll(async () => {
    const [owner] = await t.admin<{ id: string }[]>`
      insert into public.owners (tenant_id, name, phone, requires_visit_approval)
      values (${A}, 'Dueño Sin Horarios', '+573004440002', true) returning id`
    ownerNoSlots = owner?.id ?? ''
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, owner_id, images)
      values (${A}, 'Finca Rionegro', 'house', 'sale', 900000000, 'Rionegro', 'Antioquia', ${ownerNoSlots}, ${['/media/x/2.jpg']})
      returning id`
    propNoSlots = p?.id ?? ''
  })

  async function flush() {
    t.clock.set(new Date(Date.now() + 60_000))
    await dispatchOutbox(t.deps)
  }

  const inquiries = async () =>
    t.admin<{ n: number }[]>`
      select count(*)::int as n from public.availability_inquiries
      where tenant_id = ${A} and property_id = ${propNoSlots}`

  it('sin horarios: avisa al asesor UNA vez por propiedad y día (idempotente, vía outbox)', async () => {
    provider.clear()
    for (let i = 0; i < 3; i++) {
      const r = await call('get-owner-availability', {
        body: { tenant_id: A, property_id: propNoSlots, lead_id: leadA },
      })
      expect(r.status).toBe(200)
      expect(r.body.data).toEqual({
        requires_approval: true,
        owner_name: 'Dueño Sin Horarios',
        slots: [],
      })
    }
    // un propietario SIN franjas no restringe la hora (la agenda del asesor sí): la cita
    // queda pendiente de su aprobación y no se duplica la consulta del día.
    const appt = await call('create-appointment', {
      body: {
        tenant_id: A,
        lead_id: leadA,
        property_id: propNoSlots,
        scheduled_at: nextLocal(2, '10:00'),
      },
    })
    expect(appt.status).toBe(201)
    expect(appt.body.data).toMatchObject({ pending_approval: true })
    expect((await inquiries())[0]?.n).toBe(1)

    await flush()
    await flush()
    const sent = provider.sent.filter((m) => m.template?.name === 'consulta_disponibilidad')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.to).toBe('+573009990001')
    expect(sent[0]?.template?.params?.slice(0, 2)).toEqual(['Lead A', 'Finca Rionegro'])
    const logs = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.notification_logs
      where tenant_id = ${A} and template_name = 'consulta_disponibilidad'
        and related_type = 'availability_inquiry' and status = 'sent'`
    expect(logs[0]?.n).toBe(1)
  })

  it('con horarios no se consulta al asesor', async () => {
    provider.clear()
    await call('get-owner-availability', { body: { tenant_id: A, property_id: propApproval } })
    await flush()
    expect(provider.sent.some((m) => m.template?.name === 'consulta_disponibilidad')).toBe(false)
    const [r] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.availability_inquiries
      where tenant_id = ${A} and property_id = ${propApproval}`
    expect(r?.n).toBe(0)
  })

  it('al día siguiente se puede volver a consultar', async () => {
    await t.admin`update public.availability_inquiries set inquiry_date = inquiry_date - 1
      where tenant_id = ${A} and property_id = ${propNoSlots}`
    await call('get-owner-availability', { body: { tenant_id: A, property_id: propNoSlots } })
    expect((await inquiries())[0]?.n).toBe(2)
  })
})
