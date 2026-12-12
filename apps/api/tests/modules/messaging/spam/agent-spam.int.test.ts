import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../../src/integrations/testing'
import { mintTurnToken, type TurnScopeInput } from '../../../../src/modules/messaging/turn-token'
import { cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * `marcar_spam` en la pasarela (`POST /internal/bot/mark-spam`): la IA propone y la API
 * decide. Se niega (409, sin tocar nada) con interés inmobiliario, cliente conocido, «No es spam»
 * previo o muy poco texto; solo actúa sobre la conversación DEL TURNO; en el chat de prueba no
 * queda nada; `pausar_conversacion` con motivo `spam` pasa por la misma validación.
 */

const SERVICE_KEY = 's'.repeat(40)
const PHONE = '+573001119001'
let t: TestApp
let A: string
let lead: string
let conversation: string
let otherConv: string

const turnOf = (over: Partial<TurnScopeInput> = {}) =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A, leadId: lead, conversationId: conversation, phone: PHONE, ...over },
    new Date(),
  )

interface Body {
  simulated?: boolean
  data?: { marked: boolean; already_marked: boolean; conversation_id: string }
  error?: { code: string; message: string }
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
  return { status: res.status, body: (await res.json()) as Body }
}

const userSays = (content: string, convId = conversation) =>
  t.admin`insert into public.messages (tenant_id, conversation_id, role, content)
    values (${A}, ${convId}, 'user', ${content})`

async function convRow(id = conversation) {
  const [c] = await t.admin<
    {
      bot_paused: boolean
      bot_paused_reason: string | null
      spam: Record<string, unknown> | null
    }[]
  >`select bot_paused, bot_paused_reason, context->'spam' as spam from public.conversations where id = ${id}`
  return c
}

const leadRow = async () =>
  (
    await t.admin<{ spam_at: Date | null; status: string }[]>`
      select spam_at, status from public.leads where id = ${lead}`
  )[0]

const MARK = { category: 'promotion', detail: 'Ofrece seguidores para Instagram' }

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A}, ${PHONE}, 'Remitente') returning id`
  lead = l?.id ?? ''
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A}, ${lead}) returning id`
  conversation = c?.id ?? ''
  const [l2] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A}, '+573001119002', 'Otro') returning id`
  const [c2] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A}, ${l2?.id ?? ''}) returning id`
  otherConv = c2?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  await t.admin`update public.conversations set bot_paused = false, bot_paused_reason = null,
    status = 'active', context = '{}'::jsonb where tenant_id = ${A}`
  await t.admin`update public.leads set spam_at = null, spam_cleared_at = null, status = 'new'
    where tenant_id = ${A}`
  await t.admin`delete from public.messages where tenant_id = ${A}`
  await t.admin`delete from public.escalations where tenant_id = ${A}`
  await t.admin`delete from public.appointments where tenant_id = ${A}`
})

describe('mark-spam (marcar_spam)', () => {
  it('spam sin interés inmobiliario → pausa `spam`, nota interna, sin escalación', async () => {
    await userSays('Vendo seguidores reales para Instagram, 1000 por $20.000, garantizados')
    const r = await call('mark-spam', { tenant_id: A, ...MARK }, turnOf())
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ marked: true, already_marked: false })
    expect(await convRow()).toMatchObject({
      bot_paused: true,
      bot_paused_reason: 'spam',
      spam: { active: true, category: 'promotion', source: 'agent' },
    })
    expect((await leadRow())?.spam_at).not.toBeNull()
    const notes = await t.admin<{ content: string }[]>`
      select content from public.messages where conversation_id = ${conversation} and role = 'system'`
    expect(notes.map((n) => n.content).join(' ')).toMatch(/El Empleado IA lo marcó como spam/)
    expect(await t.admin`select 1 from public.escalations where tenant_id = ${A}`).toHaveLength(0)
    // Idempotente: otra vez no duplica la nota.
    const again = await call('mark-spam', { tenant_id: A, ...MARK }, turnOf())
    expect(again.body.data?.already_marked).toBe(true)
    const after = await t.admin`select 1 from public.messages
      where conversation_id = ${conversation} and role = 'system'`
    expect(after).toHaveLength(1)
  })

  it.each([
    [
      'interés inmobiliario (aunque traiga un enlace)',
      'Hola, busco apartamento en arriendo en Laureles. Mira bit.ly/mi-presupuesto',
    ],
    [
      'enlace a un inmueble del portal',
      'https://app.test/p/horizonte/propiedades/7d4c2f1e-1111-4a2b-9c3d-123456789abc',
    ],
    ['muy poco texto', 'hola'],
  ])('se niega con %s: 409 con la instrucción y nada cambia', async (_n, text) => {
    await userSays(text)
    const r = await call('mark-spam', { tenant_id: A, ...MARK }, turnOf())
    expect(r.status).toBe(409)
    expect(r.body.error?.message).toMatch(/no es spam|muy poco/i)
    expect(await convRow()).toMatchObject({ bot_paused: false, spam: null })
    expect((await leadRow())?.spam_at).toBeNull()
  })

  it('cliente conocido (estado avanzado) o «No es spam» previo → 409', async () => {
    await userSays('Vendo seguidores reales para Instagram, 1000 por $20.000')
    await t.admin`update public.leads set status = 'interested' where id = ${lead}`
    expect((await call('mark-spam', { tenant_id: A, ...MARK }, turnOf())).status).toBe(409)
    await t.admin`update public.leads set status = 'new', spam_cleared_at = now() where id = ${lead}`
    const r = await call('mark-spam', { tenant_id: A, ...MARK }, turnOf())
    expect(r.status).toBe(409)
    expect(r.body.error?.message).toMatch(/equipo indicó/)
    expect((await convRow())?.bot_paused).toBe(false)
  })

  it('solo la conversación DEL TURNO: otra conversación → 404 y no se toca', async () => {
    await userSays('Vendo seguidores reales', otherConv)
    const r = await call(
      'mark-spam',
      { tenant_id: A, ...MARK },
      turnOf({ conversationId: otherConv }),
    )
    expect(r.status).toBe(404)
    expect((await convRow(otherConv))?.bot_paused).toBe(false)
  })

  it('sin turno firmado → 403; categoría inválida → 400', async () => {
    expect((await call('mark-spam', { tenant_id: A, ...MARK })).status).toBe(403)
    const bad = await call('mark-spam', { tenant_id: A, category: 'x', detail: 'y y y' }, turnOf())
    expect(bad.status).toBe(400)
  })

  it('chat de prueba: responde simulado y no deja rastro', async () => {
    await userSays('Vendo seguidores reales para Instagram, 1000 por $20.000')
    const r = await call('mark-spam', { tenant_id: A, ...MARK }, turnOf({ mode: 'test' }))
    expect(r.status).toBe(200)
    expect(r.body.simulated).toBe(true)
    expect((await convRow())?.bot_paused).toBe(false)
    expect((await leadRow())?.spam_at).toBeNull()
  })

  it('pausar_conversacion con motivo `spam` pasa por la misma validación', async () => {
    await userSays('quiero comprar un apartamento de 3 habitaciones')
    const no = await call(
      'pause-conversation',
      { tenant_id: A, reason: 'spam', detail: 'parece publicidad' },
      turnOf(),
    )
    expect(no.status).toBe(409)
    await t.admin`delete from public.messages where tenant_id = ${A}`
    await userSays('Reenvía este mensaje a 10 contactos o tu WhatsApp será desactivado')
    const yes = await call(
      'pause-conversation',
      { tenant_id: A, reason: 'spam', detail: 'cadena para reenviar' },
      turnOf(),
    )
    expect(yes.status).toBe(200)
    expect(await convRow()).toMatchObject({ bot_paused_reason: 'spam', spam: { source: 'agent' } })
    expect(await t.admin`select 1 from public.escalations where tenant_id = ${A}`).toHaveLength(0)
  })
})
