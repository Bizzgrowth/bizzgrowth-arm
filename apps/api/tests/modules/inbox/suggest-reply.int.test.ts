import { type ReplySuggestion, replySuggestionSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { SuggestReplyRequest, SuggestReplyResult } from '../../../src/integrations/ai/assist'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  type TestApp,
} from '../../../src/integrations/testing'
import { clearSuggestCache } from '../../../src/modules/inbox/suggest/service'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { addMessage, seedConversation } from './inbox.test-helper'

/*
 * Respuesta sugerida por la IA para el asesor (CANALES-Y-BANDEJA.md §23), con la IA
 * SIMULADA: es un borrador (nunca se envía ni se guarda como mensaje), usa la ficha y los inmuebles
 * conversados sin teléfono, se reutiliza para el mismo mensaje, tiene tope diario por inmobiliaria,
 * registra el consumo (`suggest`) y la auditoría. Permisos: `conversations:write` (solo lectura →
 * 403); de otra inmobiliaria o inexistente → el mismo 404.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: { client: Client; id: string }
let reader: { client: Client; id: string }
const calls: SuggestReplyRequest[] = []
let answer: (req: SuggestReplyRequest) => SuggestReplyResult | Error = () => ({
  text: 'Hola Daniel, el 204 está en *$380.000.000*.\n\n¿Te gustaría conocerlo el sábado?',
  gaps: ['administración del 204'],
  fallback: false,
  usage: { tokens_in: 120, tokens_out: 40, model: 'deepseek-flash', provider: 'deepseek' },
})

const url = (convId: string) => `/v1/conversations/${convId}/suggest-reply`

async function property(tenantId: string, title: string, status = 'active') {
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, status)
    values (${tenantId}, ${title}, 'apartment', 'sale', 380000000, 'Chía', 'Cundinamarca', ${status})
    returning id`
  return p?.id ?? ''
}

async function messagesOf(convId: string) {
  const [r] = await t.admin<{ n: number }[]>`
    select count(*)::int as n from public.messages where conversation_id = ${convId}`
  return r?.n ?? 0
}

beforeAll(async () => {
  const ai = fakeAi()
  ai.ai.assist = {
    async suggestReply(req) {
      calls.push(req)
      const r = answer(req)
      if (r instanceof Error) throw r
      return r
    },
    async summarizeVoice() {
      return { lines: [], todos: [], fallback: true }
    },
  }
  t = await buildTestApp({ ai })
  A = await registerTenant(t.app, 'Sugerencias A')
  B = await registerTenant(t.app, 'Sugerencias B')
  await connectDefaultChannel(t, A.tenantId)
  agent = await addMember(t as unknown as IntApp, A.client, 'agent', 'Laura Asesora')
  reader = await addMember(t as unknown as IntApp, A.client, 'read_only', 'Rita Lectura')
})

beforeEach(() => clearSuggestCache())

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('respuesta sugerida ', () => {
  it('devuelve un borrador con la ficha y los inmuebles conversados; no envía ni guarda nada', async () => {
    const c = await seedConversation(t, A.tenantId, {
      name: 'Daniel',
      text: '¿Cuánto vale el 204 y cuánto es la administración?',
    })
    const shown = await property(A.tenantId, 'Apto 204 Reserva del Molino')
    const sold = await property(A.tenantId, 'Casa 9', 'sold')
    await t.admin`insert into public.conversation_context (conversation_id, tenant_id, shown_property_ids)
      values (${c.convId}, ${A.tenantId}, ${[shown, sold]}::uuid[])`
    const before = await messagesOf(c.convId)
    const res = await agent.client.post<ReplySuggestion>(url(c.convId), { trigger: 'take' })
    expect(res.status).toBe(200)
    const data = replySuggestionSchema.parse(res.body.data)
    expect(data).toMatchObject({
      gaps: ['administración del 204'],
      cached: false,
      usage: { used: 1, limit: 200 },
    })
    expect(data.text).toContain('380.000.000')
    // Borrador: nada se guardó como mensaje ni salió al canal.
    expect(await messagesOf(c.convId)).toBe(before)
    expect(t.provider.texts()).toEqual([])
    // Contexto real del cliente, sin su teléfono.
    const req = calls.at(-1)
    expect(req?.messages.at(-1)).toMatchObject({ role: 'client' })
    expect(req?.lead).toMatchObject({ name: 'Daniel' })
    expect(JSON.stringify(req)).not.toContain(c.phone)
    expect(req?.advisor_name).toBe('Laura Asesora')
    const titles = req?.properties.map((p) => [p.title, p.available])
    expect(titles).toEqual(
      expect.arrayContaining([
        ['Apto 204 Reserva del Molino', true],
        ['Casa 9', false],
      ]),
    )
    // Consumo (`suggest`) y auditoría sin el texto.
    const [usage] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.ai_usage_turns
      where tenant_id = ${A.tenantId} and source = 'suggest' and conversation_id = ${c.convId}`
    expect(usage?.n).toBe(1)
    const [log] = await t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${A.tenantId}
        and action = 'conversation.reply_suggested' and entity_id = ${c.convId}`
    expect(log?.diff).toMatchObject({ trigger: 'take', ok: true })
    expect(JSON.stringify(log?.diff)).not.toContain('380.000.000')
  })

  it('el mismo mensaje reutiliza la sugerencia sin gastar; «Otra» (fresh) vuelve a pedirla', async () => {
    const c = await seedConversation(t, A.tenantId, { text: '¿Tienen casas en Chía?' })
    await A.client.post(url(c.convId))
    const n = calls.length
    const again = await A.client.post<ReplySuggestion>(url(c.convId))
    expect(again.body.data.cached).toBe(true)
    expect(calls.length).toBe(n)
    const other = await A.client.post<ReplySuggestion>(url(c.convId), { fresh: true })
    expect(other.body.data.cached).toBe(false)
    expect(calls.length).toBe(n + 1)
    // Un mensaje NUEVO del cliente pide una sugerencia nueva.
    await addMessage(t, A.tenantId, c.convId, 'user', '¿y en Chía?')
    const fresh = await A.client.post<ReplySuggestion>(url(c.convId))
    expect(fresh.body.data.cached).toBe(false)
    expect(calls.length).toBe(n + 2)
  })

  it('permisos: solo lectura 403; otra inmobiliaria o inexistente, el mismo 404', async () => {
    const c = await seedConversation(t, A.tenantId)
    expect((await reader.client.post(url(c.convId))).status).toBe(403)
    const foreign = await B.client.post<unknown>(url(c.convId))
    const missing = await B.client.post<unknown>(url('00000000-0000-4000-8000-000000000000'))
    expect(foreign.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(foreign.body).toEqual(missing.body)
  })

  it('sin mensaje del cliente no hay nada que responder (409)', async () => {
    const c = await seedConversation(t, A.tenantId, { inboundHoursAgo: null })
    const res = await A.client.post<unknown>(url(c.convId))
    expect(res.status).toBe(409)
  })

  it('tope diario por inmobiliaria: 429 sin llamar a la IA', async () => {
    await A.client.patch('/v1/tenant', {
      settings: { inbox: { ai_reply_suggest_daily_limit: 10 } },
    })
    await t.su`insert into public.ai_usage_daily (tenant_id, day, source, provider, model, turns)
      values (${A.tenantId}, (now() at time zone 'America/Bogota')::date, 'suggest', 'x', 'tope', 10)`
    const c = await seedConversation(t, A.tenantId, { text: 'hola' })
    const n = calls.length
    const res = await A.client.post<unknown>(url(c.convId))
    expect(res.status).toBe(429)
    expect(res.body).toMatchObject({ success: false, error: { code: 'AI_SUGGEST_LIMIT' } })
    expect(calls.length).toBe(n)
    await t.su`delete from public.ai_usage_daily where tenant_id = ${A.tenantId} and model = 'tope'`
    await A.client.patch('/v1/tenant', {
      settings: { inbox: { ai_reply_suggest_daily_limit: 200 } },
    })
  })

  it('si la IA falla: 502 claro, cuenta en el consumo y queda en la auditoría', async () => {
    answer = () => new Error('caída')
    const c = await seedConversation(t, A.tenantId, { text: '¿Hay visitas el domingo?' })
    const res = await A.client.post<unknown>(url(c.convId))
    expect(res.status).toBe(502)
    expect(res.body).toMatchObject({ success: false, error: { code: 'AI_SUGGEST_FAILED' } })
    const [usage] = await t.admin<{ outcome: string }[]>`
      select outcome from public.ai_usage_turns where conversation_id = ${c.convId}`
    expect(usage?.outcome).toBe('error')
    const [log] = await t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where action = 'conversation.reply_suggested'
        and entity_id = ${c.convId}`
    expect(log?.diff).toMatchObject({ ok: false })
  })
})
