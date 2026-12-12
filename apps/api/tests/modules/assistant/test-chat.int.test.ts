import {
  type AssistantSearchTestResult,
  type AssistantState,
  type AssistantTestChatResult,
  assistantSearchTestResultSchema,
  assistantTestChatResultSchema,
  type RealtimeEvent,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunRequest, AgentRunResult } from '../../../src/integrations/ai/client'
import { buildTestApp, fakeAi, type TestApp } from '../../../src/integrations/testing'
import { verifyTurnToken } from '../../../src/modules/messaging/turn-token'
import { visitAt } from '../../support/agenda-time'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * "Probar" del módulo del asistente (`POST /v1/assistant/test-chat`, `/reset`,
 * `/knowledge/search-test`): MISMA construcción del turno que producción con el BORRADOR, la
 * publicada o una versión elegida, en modo prueba. La IA simulada llama a la pasarela real con
 * el `turn_token` del turno (como el servicio de IA): crea una cita y una escalación, y al final
 * NO queda ninguna fila (todo se deshizo), no se envía nada y el consumo queda como `test`.
 */

const SERVICE_KEY = 's'.repeat(40)
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let prop: string
let gatewayCalls: { path: string; status: number; simulated: unknown }[] = []
let replyText = 'Listo, te agendé la visita.'

const base = fakeAi()
const ai = {
  ...base,
  ai: {
    ...base.ai,
    async runAgent(req: AgentRunRequest): Promise<AgentRunResult> {
      base.runs.push(req)
      const gw = async (path: string, body: unknown) => {
        const res = await t.app.request(`/internal/bot/${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${SERVICE_KEY}`,
            'X-Tenant-Id': req.tenant.id,
            'X-Bot-Turn': req.turn_token ?? '',
          },
          body: JSON.stringify(body),
        })
        const json = (await res.json()) as { simulated?: unknown }
        gatewayCalls.push({ path, status: res.status, simulated: json.simulated })
        return res.status
      }
      const leadId = req.lead?.id ?? ''
      // una hora que la agenda acepta (día hábil, horario del equipo).
      const when = visitAt(5)
      await gw('create-appointment', {
        tenant_id: req.tenant.id,
        lead_id: leadId,
        property_id: prop,
        scheduled_at: when,
      })
      await gw('create-escalation', {
        tenant_id: req.tenant.id,
        lead_id: leadId,
        reason: 'Quiere hablar con un asesor',
      })
      return {
        reply_text: replyText,
        media: [],
        actions_performed: ['appointment_created'],
        escalated: true,
        context_update: { shown_property_ids: [prop] },
        memory_update: { profile: { name: 'Andrés', zones: ['Laureles'] } },
        usage: { tokens_in: 800, tokens_out: 40, model: 'fake-test' },
        tool_trace: [
          { name: 'solicitar_cita', success: true, duration_ms: 12, summary: 'cita sáb 10:00' },
          { name: 'crear_escalacion', success: true },
        ],
        skipped_reason: null,
        fallback: false,
      }
    },
  },
}

const ONE_HOT = `[${Array.from({ length: 1536 }, (_v, i) => (i === 0 ? 1 : 0)).join(',')}]`

async function counts(tenantId: string) {
  const [n] = await t.admin<Record<string, number>[]>`
    select (select count(*)::int from public.appointments where tenant_id = ${tenantId}) as appointments,
           (select count(*)::int from public.escalations where tenant_id = ${tenantId}) as escalations,
           (select count(*)::int from public.leads where tenant_id = ${tenantId}) as leads,
           (select count(*)::int from public.conversations where tenant_id = ${tenantId}) as conversations,
           (select count(*)::int from public.messages where tenant_id = ${tenantId}) as messages,
           (select count(*)::int from public.outbox_events where tenant_id = ${tenantId}) as outbox,
           (select count(*)::int from public.audit_log where tenant_id = ${tenantId}) as audit`
  return n
}

const chat = (c: Client, body: Record<string, unknown>) =>
  c.post<AssistantTestChatResult>('/v1/assistant/test-chat', body)

beforeAll(async () => {
  t = await buildTestApp({ ai, constants: { BOT_PRIVACY_NOTICE: true } })
  A = await registerTenant(t.app, 'Prueba Andes')
  B = await registerTenant(t.app, 'Prueba Brisas')
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${A.tenantId}, 'Apto Laureles', 'apartment', 'sale', 400000000, 'Medellín', 'Antioquia')
    returning id`
  prop = p?.id ?? ''
  // Conocimiento: un documento listo con un fragmento que trae datos privados.
  await t.admin`insert into public.owners (tenant_id, name, phone) values
    (${A.tenantId}, 'Pedro Pérez Gómez', '+573009998877')`
  const [d] = await t.admin<{ id: string }[]>`
    insert into public.documents (tenant_id, filename, file_url, status)
    values (${A.tenantId}, 'politicas.pdf', '/media/x/politicas.pdf', 'ready') returning id`
  await t.admin`insert into public.document_chunks (document_id, tenant_id, content, chunk_index, embedding)
    values (${d?.id ?? ''}, ${A.tenantId},
      'Las visitas se coordinan con Pedro Pérez Gómez al 3001234567. Se pide cédula.', 0,
      ${ONE_HOT}::vector)`
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  gatewayCalls = []
  replyText = 'Listo, te agendé la visita.'
})

describe('chat de prueba con el borrador', () => {
  it('usa el BORRADOR (sin publicar), simula las herramientas y no deja ninguna fila', async () => {
    const s = (await A.client.get<AssistantState>('/v1/assistant')).body.data
    await A.client.patch('/v1/assistant/draft/nodes/search', {
      expectedRevision: s.draftRevision,
      values: { max_properties: 1 },
    })
    const before = await counts(A.tenantId)
    const res = await chat(A.client, { message: 'Quiero visitar el apto de Laureles' })
    expect(res.status).toBe(200)
    const r = assistantTestChatResultSchema.parse(res.body.data)
    // El turno llevó el borrador.
    const req = base.runs.at(-1)
    expect(req?.assistant_config?.version).toEqual({ id: null, number: null, mode: 'draft' })
    expect(req?.assistant_config?.limits.max_properties).toBe(1)
    // Credencial en modo prueba, con plazo y lead ficticio.
    const scope = verifyTurnToken(t.deps.env.APP_ENCRYPTION_KEY, req?.turn_token ?? '', new Date())
    expect(scope).toMatchObject({ tenantId: A.tenantId, mode: 'test' })
    expect(scope?.deadline).toBeGreaterThan(Date.now())
    expect(scope?.leadId).toBe(req?.lead?.id)
    // La pasarela ejecutó y SIMULÓ.
    expect(gatewayCalls).toEqual([
      { path: 'create-appointment', status: 201, simulated: true },
      { path: 'create-escalation', status: 201, simulated: true },
    ])
    expect(r.trace).toMatchObject({
      version: { mode: 'draft' },
      simulated: true,
      tools: [
        { name: 'solicitar_cita', success: true, durationMs: 12, summary: 'cita sáb 10:00' },
        { name: 'crear_escalacion', success: true, durationMs: null, summary: null },
      ],
      usage: { model: 'fake-test', tokensIn: 800, tokensOut: 40 },
      wouldEscalate: false,
    })
    expect(r.response).toBe('Listo, te agendé la visita.')
    // Aviso de privacidad como burbuja del sistema (primera vez) y la IA lo sabe.
    expect(r.privacyNotice).toContain('Prueba Andes')
    expect(req?.conversation.privacy_notice_sent).toBe(true)
    expect(await counts(A.tenantId)).toEqual(before)
    // La publicada sigue igual: el bot de producción no se enteró del borrador.
    const st = (await A.client.get<AssistantState>('/v1/assistant')).body.data
    expect(st.changedNodes).toEqual(['search'])
  })

  it('RAG con el nodo Conocimiento y los datos privados del fragmento enmascarados', async () => {
    const res = await chat(A.client, { message: 'cómo son las visitas?' })
    const req = base.runs.at(-1)
    expect(req?.rag_context).toContain('Se pide cédula')
    expect(req?.rag_context).not.toContain('3001234567')
    expect(req?.rag_context).not.toContain('Pedro Pérez')
    expect(res.body.data.trace.rag).toMatchObject({ chunks: 1, documents: ['politicas.pdf'] })
    expect(res.body.data.privacyNotice).toBeNull()
    expect(req?.conversation.first_contact).toBe(false)
    // La memoria de la sesión (perfil devuelto por la IA) vuelve en el siguiente turno.
    expect(req?.memory?.profile).toMatchObject({ name: 'Andrés' })
  })

  it('filtro de salida igual que producción ("Nunca decir" del borrador y datos privados)', async () => {
    const s = (await A.client.get<AssistantState>('/v1/assistant')).body.data
    await A.client.patch('/v1/assistant/draft/nodes/rules', {
      expectedRevision: s.draftRevision,
      values: { never_say: [{ text: 'precio final', block_in_output: true }] },
    })
    replyText = 'Claro. El precio final es negociable. Escríbele a Pedro Pérez Gómez.'
    const res = await chat(A.client, { message: 'y el precio?' })
    expect(res.body.data.response).toBe('Claro. Escríbele a [dato privado].')
    expect(res.body.data.trace.filter).toMatchObject({ blockedSentences: 1, masked: 1 })
  })

  it('una versión elegida (mode version); la de otra inmobiliaria es 404 genérico', async () => {
    const v1 = (await A.client.get<AssistantState>('/v1/assistant')).body.data.published
    const res = await chat(A.client, { message: 'hola', config: v1?.id })
    expect(res.status).toBe(200)
    expect(base.runs.at(-1)?.assistant_config?.version).toEqual({
      id: v1?.id,
      number: 1,
      mode: 'version',
    })
    expect(res.body.data.trace.version.mode).toBe('version')
    const other = await chat(B.client, { message: 'hola', config: v1?.id })
    expect(other.status).toBe(404)
    expect(other.body.error.code).toBe('NOT_FOUND')
  })

  it('cada inmobiliaria con su sesión; reset vacía el historial; el consumo queda como test', async () => {
    const b = await chat(B.client, { message: 'hola', config: 'published' })
    expect(b.body.data.historyCount).toBe(2)
    expect(base.runs.at(-1)?.tenant.id).toBe(B.tenantId)
    expect((await A.client.post('/v1/assistant/test-chat/reset', {})).body.data).toEqual({
      reset: true,
    })
    const after = await chat(A.client, { message: 'de nuevo' })
    expect(after.body.data.historyCount).toBe(2)
    const rows = await t.admin<{ source: string; lead_id: string | null; config_mode: string }[]>`
      select source, lead_id, config_mode from public.ai_usage_turns where tenant_id = ${A.tenantId}`
    expect(rows.length).toBeGreaterThanOrEqual(5)
    expect(rows.every((r) => r.source === 'test' && r.lead_id === null)).toBe(true)
    expect(new Set(rows.map((r) => r.config_mode))).toEqual(new Set(['draft', 'version']))
  })
})

describe('probar la búsqueda del conocimiento', () => {
  it('devuelve los fragmentos con su puntuación y lo privado enmascarado', async () => {
    const res = await A.client.post<AssistantSearchTestResult>(
      '/v1/assistant/knowledge/search-test',
      { query: 'visitas' },
    )
    expect(res.status).toBe(200)
    const r = assistantSearchTestResultSchema.parse(res.body.data)
    expect(r).toMatchObject({ enabled: true, threshold: 0.5, topK: 3, maxContextChars: 2000 })
    expect(r.results).toHaveLength(1)
    expect(r.results[0]).toMatchObject({ documentName: 'politicas.pdf', similarity: 1, used: true })
    expect(r.results[0]?.content).not.toContain('3001234567')
    // Otra inmobiliaria no ve los documentos de A.
    const b = await B.client.post<AssistantSearchTestResult>(
      '/v1/assistant/knowledge/search-test',
      { query: 'visitas' },
    )
    expect(b.body.data.results).toEqual([])
  })
})

describe('«pensando…» en vivo y traza plegable del chat de prueba', () => {
  it('el paso de cada herramienta llega solo al admin que prueba y la respuesta trae la traza', async () => {
    const events: RealtimeEvent[] = []
    const off = await t.deps.realtime.subscribe(A.tenantId, (e) => events.push(e))
    const res = await chat(A.client, { message: 'Quiero visitarlo el sábado' })
    await new Promise((r) => setTimeout(r, 200))
    await off()
    expect(res.status).toBe(200)
    const r = assistantTestChatResultSchema.parse(res.body.data)
    const progress = events.flatMap((e) => (e.type === 'assistant.test_activity' ? [e.data] : []))
    expect(progress.every((p) => p.userId === A.userId)).toBe(true)
    expect(progress[0]).toMatchObject({ state: 'thinking' })
    expect(progress).toContainEqual(expect.objectContaining({ step: 'book_appointment' }))
    expect(progress).toContainEqual(expect.objectContaining({ step: 'escalate' }))
    expect(progress.at(-1)).toMatchObject({ state: 'paused' })
    // Nada de esto aparece en la Bandeja (la conversación es ficticia).
    expect(events.filter((e) => e.type === 'conversation.typing')).toEqual([])
    expect(r.turnTrace).toMatchObject({
      outcome: 'replied',
      reason: null,
      steps: [
        { tool: 'solicitar_cita', step: 'book_appointment', ok: true, ms: 12 },
        { tool: 'crear_escalacion', step: 'escalate', ok: true },
      ],
    })
  })

  it('cuando la IA falla, la traza explica que no respondería', async () => {
    const run = ai.ai.runAgent
    ai.ai.runAgent = async () => {
      throw new Error('proveedor caído')
    }
    try {
      const res = await chat(A.client, { message: 'Hola' })
      expect(res.status).toBe(200)
      const r = assistantTestChatResultSchema.parse(res.body.data)
      expect(r.turnTrace.outcome).toBe('no_reply')
      expect(r.turnTrace.reason).toMatch(/No respondería/)
    } finally {
      ai.ai.runAgent = run
    }
  })

  it('«sin respuesta» no es contingencia; la traza da el motivo y el historial no lleva respuesta', async () => {
    const run = ai.ai.runAgent
    ai.ai.runAgent = async (req) => {
      base.runs.push(req)
      return {
        reply_text: '',
        media: [],
        actions_performed: ['no_reply'],
        escalated: false,
        context_update: null,
        usage: { tokens_in: 100, tokens_out: 5, model: 'fake-test' },
        tool_trace: [{ name: 'sin_respuesta', success: true, args: { motivo: 'Se despidió' } }],
        skipped_reason: 'no_reply',
        no_reply_reason: 'Se despidió con un gracias',
        fallback: false,
      }
    }
    try {
      await A.client.post('/v1/assistant/test-chat/reset', {})
      const res = await chat(A.client, { message: 'ok, gracias 👍' })
      expect(res.status).toBe(200)
      const r = assistantTestChatResultSchema.parse(res.body.data)
      expect(r.fallback).toBe(false)
      expect(r.response).toMatch(/Decidió no responder/)
      expect(r.turnTrace).toMatchObject({ outcome: 'no_reply', steps: [] })
      expect(r.turnTrace.reason).toContain('Se despidió con un gracias')
      // El siguiente turno ve solo el mensaje del cliente, como en producción.
      await chat(A.client, { message: 'otra cosa' })
      expect(base.runs.at(-1)?.conversation.messages.map((m) => m.role)).toEqual(['user'])
    } finally {
      ai.ai.runAgent = run
    }
  })
})
