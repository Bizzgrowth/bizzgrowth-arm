import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Aislamiento del historial y de la credencial del turno (`X-Bot-Turn`):
 * un lead nunca recibe ni puede consultar mensajes, nombres, teléfonos o citas de otro lead del
 * mismo tenant (nombres parecidos) ni de otro tenant (mismo teléfono en los dos).
 */

const SERVICE_KEY = 's'.repeat(40)
const PHONE = '+573001110001'
let t: TestApp
let A: string
let B: string
let juan: { lead: string; conv: string }
let juana: { lead: string; conv: string }
let juanB: { lead: string; conv: string }
let apptJuana: string

const token = (
  scope: { tenantId: string; leadId: string; conversationId: string; phone: string },
  now = new Date(),
  ttl?: number,
) => mintTurnToken(t.deps.env.APP_ENCRYPTION_KEY, scope, now, ttl)

const turnOf = (tenantId: string, who: { lead: string; conv: string }, phone = PHONE) =>
  token({ tenantId, leadId: who.lead, conversationId: who.conv, phone })

async function call(
  path: string,
  opts: {
    method?: string
    body?: unknown
    tenant?: string
    key?: string
    turn?: string | null
  } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${opts.key ?? SERVICE_KEY}`,
  }
  if (opts.key === undefined) headers['X-Tenant-Id'] = opts.tenant ?? A
  if (opts.turn) headers['X-Bot-Turn'] = opts.turn
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return {
    status: res.status,
    text: await res.clone().text(),
    body: (await res.json()) as Record<string, unknown> & { data: Record<string, unknown> },
  }
}

async function leadWithChat(
  tenant: string,
  phone: string,
  name: string,
  lines: [string, string][],
): Promise<{ lead: string; conv: string }> {
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${tenant}, ${phone}, ${name}) returning id`
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${tenant}, ${l?.id ?? ''}) returning id`
  let i = 0
  for (const [role, content] of lines) {
    i++
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
      values (${tenant}, ${c?.id ?? ''}, ${role}, ${content}, now() - make_interval(mins => ${100 - i}))`
  }
  return { lead: l?.id ?? '', conv: c?.id ?? '' }
}

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  B = (await registerTenant(t.app)).tenantId
  juan = await leadWithChat(A, PHONE, 'Juan Pérez', [
    ['user', 'Hola, mi presupuesto es de 450 millones'],
    ['assistant', 'Perfecto Juan, busco en Laureles'],
    ['system', 'NOTA INTERNA: cliente difícil'],
    ['user', 'Me interesa Laureles, 3 habitaciones'],
  ])
  // Mismo tenant, nombre casi igual.
  juana = await leadWithChat(A, '+573001110002', 'Juana Pérez', [
    ['user', 'Mi presupuesto es de 900 millones y vivo en El Poblado'],
    ['assistant', 'Juana, te muestro opciones en El Poblado'],
  ])
  // Otro tenant, MISMO teléfono y mismo nombre.
  juanB = await leadWithChat(B, PHONE, 'Juan Pérez', [
    ['user', 'Mi presupuesto es de 1200 millones en Barranquilla'],
  ])
  const [ap] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, status)
    values (${A}, ${juana.lead}, now() + interval '3 days', 'scheduled') returning id`
  apptJuana = ap?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('search-history (B.11): solo el historial del lead del turno', () => {
  it('devuelve solo los mensajes del lead del turno, sin system ni otros leads/tenants', async () => {
    const r = await call('search-history', {
      body: { tenant_id: A, query: 'presupuesto' },
      turn: turnOf(A, juan),
    })
    expect(r.status).toBe(200)
    const msgs = r.body.data.messages as { role: string; content: string }[]
    expect(msgs.map((m) => m.content)).toEqual(['Hola, mi presupuesto es de 450 millones'])
    for (const leak of [
      '900 millones',
      'Poblado',
      '1200',
      'Barranquilla',
      'Juana',
      'NOTA INTERNA',
    ]) {
      expect(r.text).not.toContain(leak)
    }
    // Sin texto: todo su historial (sin system), del más nuevo al más viejo, paginado.
    const all = await call('search-history', {
      body: { tenant_id: A, page_size: 2 },
      turn: turnOf(A, juan),
    })
    expect((all.body.data.messages as { content: string }[]).map((m) => m.content)).toEqual([
      'Me interesa Laureles, 3 habitaciones',
      'Perfecto Juan, busco en Laureles',
    ])
    expect(all.body.data.total).toBe(3)
    expect(all.body.data.has_more).toBe(true)
    const p2 = await call('search-history', {
      body: { tenant_id: A, page_size: 2, page: 2, role: 'user' },
      turn: turnOf(A, juan),
    })
    expect(p2.body.data.total).toBe(2)
    expect(p2.body.data.messages).toEqual([])
  })

  it('búsqueda sin tildes y por varias palabras', async () => {
    const r = await call('search-history', {
      body: { tenant_id: A, query: 'LAURELES habitaciones' },
      turn: turnOf(A, juan),
    })
    expect((r.body.data.messages as { content: string }[]).map((m) => m.content)).toEqual([
      'Me interesa Laureles, 3 habitaciones',
    ])
    const accents = await call('search-history', {
      body: { tenant_id: A, query: 'habitación' },
      turn: turnOf(A, juan),
    })
    expect((accents.body.data.messages as unknown[]).length).toBe(1)
    // Un turno de otro tenant no vale con X-Tenant-Id de A.
    const cross = await call('search-history', {
      body: { tenant_id: A, query: 'presupuesto' },
      turn: turnOf(B, juanB),
    })
    expect(cross.status).toBe(403)
  })

  it('el mismo teléfono en el otro tenant solo ve lo suyo', async () => {
    const r = await call('search-history', {
      body: { tenant_id: B, query: 'presupuesto' },
      tenant: B,
      turn: turnOf(B, juanB),
    })
    expect((r.body.data.messages as { content: string }[]).map((m) => m.content)).toEqual([
      'Mi presupuesto es de 1200 millones en Barranquilla',
    ])
    // Solo el contenido: un id o una hora al azar del cuerpo puede llevar «450» (intermitente).
    const contents = (r.body.data.messages as { content: string }[]).map((m) => m.content)
    expect(contents.join('\n')).not.toContain('450')
  })

  it('el cuerpo no puede elegir el lead ni la conversación (400)', async () => {
    for (const extra of [
      { lead_id: juana.lead },
      { conversation_id: juana.conv },
      { phone: PHONE },
    ]) {
      const r = await call('search-history', {
        body: { tenant_id: A, query: 'presupuesto', ...extra },
        turn: turnOf(A, juan),
      })
      expect(r.status).toBe(400)
    }
  })

  it('sin credencial de turno 403; manipulada o vencida 401; clave API del tenant 401 (SEC-05)', async () => {
    expect((await call('search-history', { body: { tenant_id: A } })).status).toBe(403)

    const good = turnOf(A, juan)
    const [pre, payload, mac] = good.split('.')
    const forged = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString())
    forged.leadId = juana.lead
    const tampered = `${pre}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${mac}`
    expect((await call('search-history', { body: { tenant_id: A }, turn: tampered })).status).toBe(
      401,
    )
    const expired = token(
      { tenantId: A, leadId: juan.lead, conversationId: juan.conv, phone: PHONE },
      new Date(Date.now() - 3600_000),
      60,
    )
    expect((await call('search-history', { body: { tenant_id: A }, turn: expired })).status).toBe(
      401,
    )

    const key = `imb_${'c3'.repeat(32)}`
    const h = createHash('sha256').update(key).digest('hex')
    await t.admin`insert into public.api_keys (tenant_id, name, key_hash, key_prefix, scopes)
      values (${A}, 'hist', ${h}, ${key.slice(4, 12)}, ${['read', 'write']})`
    expect((await call('search-history', { body: { tenant_id: A }, key })).status).toBe(401)
  })
})

describe('credencial del turno en el resto de la pasarela', () => {
  it('get-appointments con turno devuelve solo las citas del lead del turno', async () => {
    const own = await call(`get-appointments?tenant_id=${A}`, { turn: turnOf(A, juan) })
    expect(own.status).toBe(200)
    expect(own.body.data.appointments).toEqual([])
    expect(own.text).not.toContain('Juana')
    const other = await call(`get-appointments?tenant_id=${A}&lead_id=${juana.lead}`, {
      turn: turnOf(A, juan),
    })
    expect(other.status).toBe(404)
  })

  it('no se puede cancelar, notificar ni escribir sobre otro lead (404 genérico)', async () => {
    const turn = turnOf(A, juan)
    const cancel = await call('cancel-appointment', {
      method: 'PATCH',
      body: { tenant_id: A, appointment_id: apptJuana },
      turn,
    })
    expect(cancel.status).toBe(404)
    const [st] = await t.admin<{ status: string }[]>`
      select status from public.appointments where id = ${apptJuana}`
    expect(st?.status).toBe('scheduled')
    expect(
      (
        await call('notify-appointment', {
          body: { tenant_id: A, appointment_id: apptJuana },
          turn,
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await call('update-lead', {
          body: { tenant_id: A, phone: '+573001110002', notes: 'x' },
          turn,
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await call('create-escalation', {
          body: { tenant_id: A, lead_id: juana.lead, reason: 'user_request' },
          turn,
        })
      ).status,
    ).toBe(404)
    expect(
      (await call(`get-lead-context?tenant_id=${A}&phone=%2B573001110002`, { turn })).status,
    ).toBe(404)
    // Sobre SU propio lead sí funciona.
    const mine = await call('update-lead', {
      body: { tenant_id: A, phone: PHONE, notes: 'quiere balcón' },
      turn,
    })
    expect(mine.status).toBe(200)
    expect(mine.body.data.lead_id).toBe(juan.lead)
  })
})
