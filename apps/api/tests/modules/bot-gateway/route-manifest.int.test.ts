import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { BOT_ROUTES, botRouteDrift } from '../../../src/modules/bot-gateway/route-manifest'
import { botGatewayRoutes } from '../../../src/modules/bot-gateway/routes'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { visitAt } from '../../support/agenda-time'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * LISTA BLANCA de la pasarela del asistente (`/internal/bot/*`). La matriz de módulos del
 * «Empleado IA»: propiedades en SOLO LECTURA (más los contadores de vistas), leads, citas,
 * escalaciones, historial y pausa de ESA conversación, información pública de la inmobiliaria.
 * Cualquier ruta nueva rompe esta prueba hasta declararla (y la API no arranca sin declararla).
 * Además: ninguna ruta (con cuerpos válidos y el turno) cambia propiedades, propietarios,
 * usuarios, la configuración ni OTRO lead; el turno amarra tenant + lead + conversación.
 */

const EXPECTED = {
  read: [
    'GET /get-appointments',
    'GET /get-lead-context',
    'POST /get-free-slots',
    'POST /get-owner-availability',
    'POST /get-property',
    'POST /get-tenant-config',
    'POST /get-tenant-info',
    'POST /search-history',
    'POST /search-knowledge',
    'POST /search-properties',
  ],
  write: [
    'PATCH /cancel-appointment',
    'POST /confirm-attendance',
    'POST /create-appointment',
    'POST /create-escalation',
    'POST /log-conversation',
    'POST /log-property-views',
    'POST /mark-spam',
    'POST /notify-appointment',
    'POST /pause-conversation',
    'POST /reschedule-appointment',
    'POST /update-lead',
  ],
}

const SERVICE_KEY = 's'.repeat(40)
const PHONE = '+573001117001'
const OTHER_PHONE = '+573001117002'
let t: TestApp
let A: string
let B: string
let lead: string
let other: string
let conversation: string
let prop: string
let propB: string
let appt: string

const turnOf = (tenantId = A, leadId = lead, conversationId = conversation, phone = PHONE) =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId, leadId, conversationId, phone },
    new Date(),
  )

async function call(
  path: string,
  opts: { method?: string; body?: unknown; turn?: string; tenant?: string } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${SERVICE_KEY}`,
    'X-Tenant-Id': opts.tenant ?? A,
  }
  if (opts.turn) headers['X-Bot-Turn'] = opts.turn
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

/** Una petición válida por ruta de la lista blanca (clave = método + ruta). */
const requests = (): Record<string, { path: string; method?: string; body?: unknown }> => ({
  'POST /search-properties': { path: 'search-properties', body: { tenant_id: A } },
  'POST /get-property': { path: 'get-property', body: { tenant_id: A, property_id: prop } },
  'POST /get-tenant-info': { path: 'get-tenant-info', body: { tenant_id: A } },
  'POST /get-tenant-config': { path: 'get-tenant-config', body: { tenant_id: A } },
  'POST /get-owner-availability': {
    path: 'get-owner-availability',
    body: { tenant_id: A, property_id: prop, lead_id: lead },
  },
  'POST /get-free-slots': { path: 'get-free-slots', body: { tenant_id: A, property_id: prop } },
  'GET /get-lead-context': {
    path: `get-lead-context?tenant_id=${A}&phone=${encodeURIComponent(PHONE)}`,
  },
  'GET /get-appointments': { path: `get-appointments?tenant_id=${A}&lead_id=${lead}` },
  'POST /search-history': { path: 'search-history', body: { tenant_id: A } },
  // `buscar_conocimiento` (solo lectura de documentos visibles para el Empleado IA).
  'POST /search-knowledge': {
    path: 'search-knowledge',
    body: { tenant_id: A, query: 'requisitos' },
  },
  'POST /update-lead': {
    path: 'update-lead',
    body: { tenant_id: A, lead_id: lead, notes: 'quiere balcón', zone: 'Laureles' },
  },
  'POST /log-conversation': {
    path: 'log-conversation',
    body: { tenant_id: A, lead_id: lead, message: { role: 'user', content: 'hola' } },
  },
  'POST /log-property-views': {
    path: 'log-property-views',
    body: { tenant_id: A, lead_id: lead, property_ids: [prop] },
  },
  'POST /create-escalation': {
    path: 'create-escalation',
    body: { tenant_id: A, lead_id: lead, reason: 'Quiere hablar con un asesor' },
  },
  'POST /create-appointment': {
    path: 'create-appointment',
    body: { tenant_id: A, lead_id: lead, property_id: prop, scheduled_at: visitAt(5) },
  },
  'POST /reschedule-appointment': {
    path: 'reschedule-appointment',
    body: { tenant_id: A, appointment_id: appt, scheduled_at: visitAt(6) },
  },
  'POST /confirm-attendance': {
    path: 'confirm-attendance',
    body: { tenant_id: A, appointment_id: appt, response: 'yes' },
  },
  'POST /notify-appointment': {
    path: 'notify-appointment',
    body: { tenant_id: A, appointment_id: appt },
  },
  'PATCH /cancel-appointment': {
    path: 'cancel-appointment',
    method: 'PATCH',
    body: { tenant_id: A, appointment_id: appt, reason: 'ya no puede' },
  },
  'POST /pause-conversation': {
    path: 'pause-conversation',
    body: { tenant_id: A, reason: 'bot_detected', detail: 'responde con un menú numerado' },
  },
  // validado (con poco texto o interés inmobiliario responde 409 sin tocar nada).
  'POST /mark-spam': {
    path: 'mark-spam',
    body: { tenant_id: A, category: 'promotion', detail: 'ofrece seguidores' },
  },
})

/** Todo lo que la IA NUNCA puede cambiar (propiedades sin contadores, dueños, equipo, ajustes, otro lead). */
async function snapshot() {
  const [row] = await t.admin<{ s: string }[]>`
    select md5(concat_ws('|',
      (select string_agg(md5((to_jsonb(p) - 'view_count' - 'last_viewed_at' - 'updated_at')::text), ',' order by id)
         from public.properties p where tenant_id in (${A}, ${B})),
      (select string_agg(md5(to_jsonb(o)::text), ',' order by id) from public.owners o where tenant_id in (${A}, ${B})),
      (select string_agg(md5(to_jsonb(u)::text), ',' order by id) from public.users u where tenant_id in (${A}, ${B})),
      (select string_agg(md5((to_jsonb(x) - 'updated_at')::text), ',' order by id) from public.tenants x where id in (${A}, ${B})),
      (select string_agg(md5((to_jsonb(l) - 'updated_at')::text), ',' order by id) from public.leads l where id = ${other}),
      (select count(*)::text from public.conversations where lead_id = ${other} and bot_paused),
      (select count(*)::text from public.messages m join public.conversations c on c.id = m.conversation_id where c.lead_id = ${other})
    )) as s`
  return row?.s ?? ''
}

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  B = (await registerTenant(t.app)).tenantId
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A}, ${PHONE}, 'Ana') returning id`
  lead = l?.id ?? ''
  const [o] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, notes) values (${A}, ${OTHER_PHONE}, 'Otro', 'intacto')
    returning id`
  other = o?.id ?? ''
  await t.admin`insert into public.conversations (tenant_id, lead_id) values (${A}, ${other})`
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A}, ${lead}) returning id`
  conversation = c?.id ?? ''
  // ya hubo una respuesta (la pausa se rechaza en el primer turno del cliente).
  await t.admin`insert into public.messages (tenant_id, conversation_id, role, content)
    values (${A}, ${conversation}, 'assistant', 'Hola, ¿en qué te ayudo?')`
  const [owner] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone) values (${A}, 'Propietaria Secreta', '+573009998877')
    returning id`
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, zone,
      address, owner_id, images, amenities, stratum, parking_spots, property_code, description)
    values (${A}, 'Apto Laureles', 'apartment', 'sale', 450000000, 'Medellín', 'Antioquia', 'Laureles',
      'Cra 70 # 1-23 apto 501', ${owner?.id ?? null}, ${['/media/x/a.jpg']}, ${['piscina', 'gimnasio']}, 4, 1,
      'HZ-101', 'Balcón con vista')
    returning id`
  prop = p?.id ?? ''
  const [pb] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${B}, 'Casa de B', 'house', 'sale', 900000000, 'Bogotá', 'Cundinamarca') returning id`
  propB = pb?.id ?? ''
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
    values (${A}, ${lead}, ${prop}, ${visitAt(4)}, 'scheduled') returning id`
  appt = a?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('lista blanca de /internal/bot/*', () => {
  it('el conjunto de rutas es EXACTAMENTE el esperado, con su lectura/escritura', () => {
    const byAccess = (access: 'read' | 'write') =>
      Object.entries(BOT_ROUTES)
        .filter(([, spec]) => spec.access === access)
        .map(([k]) => k)
        .sort()
    expect({ read: byAccess('read'), write: byAccess('write') }).toEqual(EXPECTED)
    expect(botRouteDrift(botGatewayRoutes(t.deps).routes)).toEqual({ undeclared: [], missing: [] })
  })

  it('una ruta registrada sin declarar se detecta (la API no arrancaría)', () => {
    const drift = botRouteDrift([
      ...Object.keys(BOT_ROUTES).map((k) => ({
        method: k.split(' ')[0] ?? '',
        path: k.split(' ')[1] ?? '',
      })),
      { method: 'POST', path: '/update-property' },
    ])
    expect(drift).toEqual({ undeclared: ['POST /update-property'], missing: [] })
  })

  it('solo `property_views` escribe sobre propiedades; ninguna escritura es de propiedades, dueños, equipo o ajustes', () => {
    const scopes = new Set(
      Object.values(BOT_ROUTES)
        .filter((s) => s.access === 'write')
        .map((s) => s.scope),
    )
    expect([...scopes].sort()).toEqual([
      'escalations',
      'property_views',
      'turn_appointments',
      'turn_conversation',
      'turn_lead',
    ])
  })

  it('las rutas de lead exigen el turno: sin él, 403 genérico', async () => {
    for (const [key, spec] of Object.entries(BOT_ROUTES)) {
      if (!spec.turn) continue
      const r = requests()[key]
      const res = await call(r?.path ?? '', { method: r?.method, body: r?.body })
      expect({ key, status: res.status }).toEqual({ key, status: 403 })
    }
  })

  it('TODAS las rutas con el turno: propiedades (salvo contadores), dueños, equipo, ajustes y el otro lead quedan intactos', async () => {
    const before = await snapshot()
    const [views] = await t.admin<
      { v: number }[]
    >`select view_count as v from public.properties where id = ${prop}`
    const turn = turnOf()
    const statuses: Record<string, number> = {}
    for (const key of Object.keys(BOT_ROUTES)) {
      const r = requests()[key]
      expect(r, `falta la petición de prueba de ${key}`).toBeDefined()
      const res = await call(r?.path ?? '', { method: r?.method, body: r?.body, turn })
      statuses[key] = res.status
      expect({ key, server: res.status >= 500 }).toEqual({ key, server: false })
    }
    expect(await snapshot()).toBe(before)
    const [after] = await t.admin<
      { v: number }[]
    >`select view_count as v from public.properties where id = ${prop}`
    // mostrar un inmueble ya no suma visitas del portal (queda en lead_property_views).
    expect((after?.v ?? 0) - (views?.v ?? 0)).toBe(0)
    expect(statuses['POST /get-property']).toBe(200)
    expect(statuses['POST /pause-conversation']).toBe(200)
  })
})

describe('el turno amarra tenant + lead + conversación', () => {
  it('turno de A con la cabecera de B → 403; tenant_id ajeno en el cuerpo → 403', async () => {
    const r1 = await call('update-lead', {
      tenant: B,
      turn: turnOf(),
      body: { tenant_id: B, lead_id: lead, notes: 'x' },
    })
    expect(r1.status).toBe(403)
    const r2 = await call('get-property', { body: { tenant_id: B, property_id: propB } })
    expect(r2.status).toBe(403)
  })

  it('con el turno de Ana nadie toca al otro lead (mismo 404 que inexistente)', async () => {
    const turn = turnOf()
    for (const r of [
      { path: 'update-lead', body: { tenant_id: A, lead_id: other, notes: 'intrusa' } },
      { path: 'log-property-views', body: { tenant_id: A, lead_id: other, property_ids: [prop] } },
      {
        path: 'create-escalation',
        body: { tenant_id: A, lead_id: other, reason: 'Escala al otro' },
      },
      {
        path: 'log-conversation',
        body: { tenant_id: A, lead_id: other, message: { role: 'system', content: 'falsa' } },
      },
    ]) {
      expect({ path: r.path, status: (await call(r.path, { body: r.body, turn })).status }).toEqual(
        {
          path: r.path,
          status: 404,
        },
      )
    }
    const [o] = await t.admin<
      { notes: string }[]
    >`select notes from public.leads where id = ${other}`
    expect(o?.notes).toBe('intacto')
  })

  it('pause-conversation solo pausa la conversación DEL TURNO (otra conversación → 404)', async () => {
    const [c2] = await t.admin<{ id: string }[]>`
      select id from public.conversations where lead_id = ${other} limit 1`
    const res = await call('pause-conversation', {
      body: { tenant_id: A, reason: 'abuse', detail: 'insultos' },
      turn: turnOf(A, other, conversation, OTHER_PHONE),
    })
    expect(res.status).toBe(404)
    const [row] = await t.admin<{ bot_paused: boolean }[]>`
      select bot_paused from public.conversations where id = ${c2?.id ?? ''}`
    expect(row?.bot_paused).toBe(false)
  })

  it('get-property de una propiedad de OTRA inmobiliaria → 404 (igual que inexistente)', async () => {
    const res = await call('get-property', { body: { tenant_id: A, property_id: propB } })
    expect(res.status).toBe(404)
  })
})
