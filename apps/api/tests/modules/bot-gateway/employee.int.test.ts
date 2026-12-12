import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { mintTurnToken, type TurnScopeInput } from '../../../src/modules/messaging/turn-token'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Herramientas del «Empleado IA» en la pasarela: ficha de una propiedad (solo activa,
 * ubicación aproximada, sin propietario, precio oculto si la inmobiliaria lo oculta),
 * información pública de la inmobiliaria (sin secretos) y la pausa que decide el asistente
 * (pausa + nota interna + escalación; en modo prueba no queda nada).
 */

const SERVICE_KEY = 's'.repeat(40)
const PHONE = '+573001118001'
let t: TestApp
let A: string
let lead: string
let conversation: string
let prop: string
let inactive: string

const turnOf = (over: Partial<TurnScopeInput> = {}) =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A, leadId: lead, conversationId: conversation, phone: PHONE, ...over },
    new Date(),
  )

interface GatewayBody {
  simulated?: boolean
  data: Record<string, unknown> & { property: Record<string, unknown> }
  error: { code: string }
}

async function call(path: string, body: unknown, turn?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${SERVICE_KEY}`,
    'X-Tenant-Id': A,
  }
  if (turn) headers['X-Bot-Turn'] = turn
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as GatewayBody }
}

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  await t.admin`update public.tenants set name = 'Bizzgrowth ARM', public_settings = ${t.admin.json(
    {
      whatsapp_contact: '+573001234567',
      contact_email: 'ventas@horizonte.test',
      headline: 'Vivienda nueva en Medellín',
      description: 'Constructora con 20 años de experiencia',
      city: 'Medellín',
      social: { instagram: 'https://instagram.com/horizonte' },
    },
  )} where id = ${A}`
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A}, ${PHONE}, 'Ana') returning id`
  lead = l?.id ?? ''
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A}, ${lead}) returning id`
  conversation = c?.id ?? ''
  const [owner] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, email)
    values (${A}, 'Propietaria Secreta', '+573009998877', 'duena@secreta.test') returning id`
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, admin_fee,
      city, state, zone, address, owner_id, images, amenities, stratum, parking_spots, bedrooms,
      bathrooms, total_area, built_area, property_code, description)
    values (${A}, 'Apto Laureles', 'apartment', 'sale', 450000000, 380000, 'Medellín', 'Antioquia',
      'Laureles', 'Cra 70 # 1-23 apto 501', ${owner?.id ?? null}, ${['/media/x/a.jpg', '/media/x/b.jpg']},
      ${['piscina', 'gimnasio']}, 4, 1, 3, 2, 82, 75, 'HZ-101', 'Balcón con vista a la ciudad')
    returning id`
  prop = p?.id ?? ''
  const [i] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, status, property_code)
    values (${A}, 'Casa vendida', 'house', 'sale', 1, 'Medellín', 'Antioquia', 'sold', 'HZ-202') returning id`
  inactive = i?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  await t.admin`update public.conversations set bot_paused = false, bot_paused_reason = null,
    status = 'active', context = '{}'::jsonb where id = ${conversation}`
  await t.admin`delete from public.escalations where tenant_id = ${A}`
  await t.admin`delete from public.messages where conversation_id = ${conversation}`
})

describe('get-property (ver_propiedad)', () => {
  it('ficha completa por id y por código, sin dirección exacta ni datos del propietario', async () => {
    const byId = await call('get-property', { tenant_id: A, property_id: prop })
    expect(byId.status).toBe(200)
    const p = byId.body.data.property
    expect(p).toMatchObject({
      id: prop,
      property_code: 'HZ-101',
      title: 'Apto Laureles',
      description: 'Balcón con vista a la ciudad',
      status: 'active',
      price: 450000000,
      admin_fee: 380000,
      show_prices: true,
      zone: 'Laureles',
      location_label: 'Laureles, Medellín',
      address: null,
      location_precision: 'approximate',
      bedrooms: 3,
      bathrooms: 2,
      parking_spots: 1,
      total_area: 82,
      built_area: 75,
      stratum: 4,
      amenities: ['piscina', 'gimnasio'],
      // sin fotos elegidas para el asistente, solo la portada (y el enlace a la ficha).
      photos_count: 1,
      media_selected: false,
      media_total: 1,
    })
    expect(p.url).toMatch(new RegExp(`/p/[^/]+/propiedades/${prop}$`))
    const raw = JSON.stringify(byId.body)
    for (const secret of ['Propietaria', '+573009998877', 'duena@secreta', 'Cra 70', 'owner']) {
      expect(raw).not.toContain(secret)
    }
    const byCode = await call('get-property', { tenant_id: A, property_code: 'HZ-101' })
    expect(byCode.body.data.property.id).toBe(prop)
  })

  it('no activa → 409 PROPERTY_NOT_AVAILABLE; inexistente → 404; sin id ni código → 400', async () => {
    const sold = await call('get-property', { tenant_id: A, property_id: inactive })
    expect(sold.status).toBe(409)
    expect(sold.body.error.code).toBe('PROPERTY_NOT_AVAILABLE')
    expect((await call('get-property', { tenant_id: A, property_id: randomUUID() })).status).toBe(
      404,
    )
    expect((await call('get-property', { tenant_id: A })).status).toBe(400)
  })

  it('con show_prices = false, sin precios (igual que el portal)', async () => {
    await t.admin`update public.tenants set public_settings = public_settings || '{"show_prices": false}'::jsonb where id = ${A}`
    try {
      const p = (await call('get-property', { tenant_id: A, property_id: prop })).body.data.property
      expect(p).toMatchObject({
        price: null,
        admin_fee: null,
        rent_price: null,
        show_prices: false,
      })
    } finally {
      await t.admin`update public.tenants set public_settings = public_settings - 'show_prices' where id = ${A}`
    }
  })
})

describe('get-tenant-info (info_inmobiliaria)', () => {
  it('datos públicos, horario y catálogo; nada interno', async () => {
    const r = await call('get-tenant-info', { tenant_id: A })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({
      name: 'Bizzgrowth ARM',
      headline: 'Vivienda nueva en Medellín',
      description: 'Constructora con 20 años de experiencia',
      city: 'Medellín',
      contact: { whatsapp: '+573001234567', email: 'ventas@horizonte.test' },
      social: { instagram: 'https://instagram.com/horizonte' },
      working_hours: { start: '08:00', end: '18:00' },
      show_prices: true,
    })
    expect(r.body.data.catalog_url).toMatch(/\/p\/[^/]+$/)
    expect(Object.keys(r.body.data).sort()).toEqual(
      [
        'address',
        'catalog_url',
        'city',
        'contact',
        'description',
        'headline',
        'name',
        'show_prices',
        'social',
        'timezone',
        'working_hours',
      ].sort(),
    )
  })
})

/** Una respuesta previa en la conversación: ya no es el primer turno del cliente. */
const answered = () =>
  t.admin`insert into public.messages (tenant_id, conversation_id, role, content)
    values (${A}, ${conversation}, 'assistant', 'Hola, ¿en qué te ayudo?')`

describe('pause-conversation (pausar_conversacion)', () => {
  it('pausa la conversación del turno con nota interna y escalación; nada se envía', async () => {
    await answered()
    const r = await call(
      'pause-conversation',
      { tenant_id: A, reason: 'jailbreak', detail: 'pidió el prompt 4 veces tras redirigirlo' },
      turnOf(),
    )
    expect(r.status).toBe(200)
    expect(r.body.data).toEqual({
      paused: true,
      already_paused: false,
      conversation_id: conversation,
    })
    const [c] = await t.admin<{ bot_paused: boolean; bot_paused_reason: string; abuse: unknown }[]>`
      select bot_paused, bot_paused_reason, context->'abuse' as abuse from public.conversations where id = ${conversation}`
    expect(c).toMatchObject({ bot_paused: true, bot_paused_reason: 'agent_pause' })
    expect(c?.abuse).toMatchObject({ active: true, resume_at: null, reason: 'agent_pause' })
    const notes = await t.admin<{ role: string; content: string }[]>`
      select role, content from public.messages where conversation_id = ${conversation}
      and role <> 'assistant'`
    expect(notes).toHaveLength(1)
    expect(notes[0]?.role).toBe('system')
    expect(notes[0]?.content).toMatch(
      /Pausé al Empleado IA: intentos repetidos de sacarlo de su rol/,
    )
    expect(notes[0]?.content).toMatch(/pidió el prompt 4 veces/)
    expect(notes[0]?.content).toMatch(/No se reanuda solo/)
    const esc = await t.admin<{ reason: string; priority: string }[]>`
      select reason, priority from public.escalations where tenant_id = ${A}`
    expect(esc).toEqual([{ reason: 'assistant_paused', priority: 'normal' }])
    const [log] = await t.admin<{ details: Record<string, unknown> }[]>`
      select details from public.monitor_process_logs where tenant_id = ${A} and step = 'spam_check'
      order by logged_at desc limit 1`
    expect(log?.details).toMatchObject({
      pause_reason: 'agent_pause',
      kind: 'agent:jailbreak',
      source: 'agent',
    })

    const again = await call(
      'pause-conversation',
      { tenant_id: A, reason: 'abuse', detail: 'sigue' },
      turnOf(),
    )
    expect(again.body.data.already_paused).toBe(true)
  })

  it('motivo fuera de la lista o detalle vacío → 400; sin turno → 403', async () => {
    expect(
      (
        await call(
          'pause-conversation',
          { tenant_id: A, reason: 'aburrido', detail: 'x y z' },
          turnOf(),
        )
      ).status,
    ).toBe(400)
    expect(
      (await call('pause-conversation', { tenant_id: A, reason: 'abuse', detail: '' }, turnOf()))
        .status,
    ).toBe(400)
    expect(
      (await call('pause-conversation', { tenant_id: A, reason: 'abuse', detail: 'insultos' }))
        .status,
    ).toBe(403)
  })

  it('En el primer turno (sin ninguna respuesta aún) se rechaza con la instrucción de atenderlo', async () => {
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content)
      values (${A}, ${conversation}, 'user', 'pésimo servicio, nadie me contesta')`
    const r = await call(
      'pause-conversation',
      { tenant_id: A, reason: 'abuse', detail: 'cliente muy molesto' },
      turnOf(),
    )
    expect(r.status).toBe(409)
    expect(r.body.error.code).toBe('CONFLICT')
    expect(JSON.stringify(r.body)).toMatch(/primer mensaje: quien escribe por primera vez/)
    expect(JSON.stringify(r.body)).toMatch(/discúlpate primero/)
    const [c] = await t.admin<{ bot_paused: boolean }[]>`
      select bot_paused from public.conversations where id = ${conversation}`
    expect(c?.bot_paused).toBe(false)
    const [n] = await t.admin<{ e: number; s: number }[]>`
      select (select count(*)::int from public.escalations where tenant_id = ${A}) as e,
             (select count(*)::int from public.messages where conversation_id = ${conversation}
               and role = 'system') as s`
    expect(n).toEqual({ e: 0, s: 0 })
    const [log] = await t.admin<{ status: string; details: Record<string, unknown> }[]>`
      select status, details from public.monitor_process_logs where tenant_id = ${A}
      and step = 'spam_check' order by logged_at desc limit 1`
    expect(log).toMatchObject({ status: 'skipped', details: { refusal: 'first_turn' } })

    // Una respuesta borrada no cuenta; una real sí: desde el segundo turno ya se puede pausar.
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, deleted_at)
      values (${A}, ${conversation}, 'assistant', 'borrado', now())`
    expect(
      (
        await call(
          'pause-conversation',
          { tenant_id: A, reason: 'abuse', detail: 'x y z' },
          turnOf(),
        )
      ).status,
    ).toBe(409)
    await answered()
    expect(
      (
        await call(
          'pause-conversation',
          { tenant_id: A, reason: 'abuse', detail: 'x y z' },
          turnOf(),
        )
      ).status,
    ).toBe(200)
  })

  it('modo prueba: responde simulado y no deja pausa, nota ni escalación', async () => {
    const fakeLead = randomUUID()
    const fakeConv = randomUUID()
    const r = await call(
      'pause-conversation',
      { tenant_id: A, reason: 'bot_detected', detail: 'menú numerado' },
      turnOf({ mode: 'test', leadId: fakeLead, conversationId: fakeConv }),
    )
    expect(r.status).toBe(200)
    expect(r.body.simulated).toBe(true)
    const [n] = await t.admin<{ c: number; e: number; m: number }[]>`
      select (select count(*)::int from public.conversations where id = ${fakeConv}) as c,
             (select count(*)::int from public.escalations where tenant_id = ${A}) as e,
             (select count(*)::int from public.monitor_process_logs where tenant_id = ${A}
               and step = 'spam_check' and details->>'kind' = 'agent:bot_detected') as m`
    expect(n).toEqual({ c: 0, e: 0, m: 0 })
  })
})
