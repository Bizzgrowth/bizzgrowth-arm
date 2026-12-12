import {
  ASSISTANT_FIELDS_MOVED_MESSAGE,
  type AssistantState,
  type AssistantUsage,
  assistantRuntimeSchema,
  assistantUsageSchema,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunRequest } from '../../../src/integrations/ai/client'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import type { InboundMessage } from '../../../src/integrations/whatsapp'
import { assistantConfigCache } from '../../../src/modules/assistant/runtime'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * el asistente configurable EN CALIENTE en el pipeline, con 2 inmobiliarias:
 *  - cada turno lleva `assistant_config` (versión publicada leída en ese turno) + `tenant_profile`
 *    y las herramientas filtradas por los nodos;
 *  - publicar se aplica en el SIGUIENTE mensaje, sin reiniciar nada (misma app, misma caché);
 *  - una inmobiliaria nunca recibe la configuración de otra;
 *  - "Nunca decir" con bloqueo quita la oración en el filtro de salida;
 *  - el consumo queda en `ai_usage_turns` / `ai_usage_monthly` y `GET /v1/assistant/usage`;
 *  - instrucciones y saludo se editan SOLO en el módulo: `PATCH /v1/tenant` los rechaza.
 */

const CLIENT = '+573001112299'
let t: TestApp
let A: { tenantId: string; channelId: string; client: Client }
let B: { tenantId: string; channelId: string; client: Client }
let seq = 0
let reply: (req: AgentRunRequest) => Record<string, unknown> = () => ({})

const provider = fakeProvider('evolution')
const ai = fakeAi((req) => reply(req))
const clock = testClock()

function msg(tenant: typeof A, text: string): InboundMessage {
  seq++
  return {
    tenantId: tenant.tenantId,
    channelId: tenant.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `HOT-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Caliente',
    timestamp: new Date(clock.now().getTime()),
  }
}

/** Un mensaje del cliente → turno completo (buffer vencido) → petición que recibió la IA. */
async function turn(tenant: typeof A, text: string): Promise<AgentRunRequest> {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, {
    ...serializeInbound(msg(tenant, text)),
  })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
  const last = ai.runs.at(-1)
  if (!last) throw new Error('la IA no recibió el turno')
  return last
}

async function publish(c: Client, node: string, values: Record<string, unknown>, note: string) {
  const s = (await c.get<AssistantState>('/v1/assistant')).body.data
  const saved = await c.patch<AssistantState>(`/v1/assistant/draft/nodes/${node}`, {
    expectedRevision: s.draftRevision,
    values,
  })
  expect(saved.status).toBe(200)
  const pub = await c.post<AssistantState>('/v1/assistant/publish', {
    expectedRevision: saved.body.data.draftRevision,
    note,
  })
  expect(pub.status).toBe(200)
  return pub.body.data
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app, 'Caliente Andes')
  const b = await registerTenant(t.app, 'Caliente Brisas')
  A = { ...a, channelId: await connectDefaultChannel(t, a.tenantId) }
  B = { ...b, channelId: await connectDefaultChannel(t, b.tenantId) }
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  provider.clear()
  reply = () => ({})
})

describe('turno en caliente', () => {
  it('sin versión: valores por defecto (mode default), perfil de la empresa y herramientas', async () => {
    const req = await turn(B, 'Hola, busco casa')
    const cfg = assistantRuntimeSchema.parse(req.assistant_config)
    expect(cfg.version).toEqual({ id: null, number: null, mode: 'default' })
    expect(cfg.tools).toEqual(
      expect.arrayContaining(['buscar_propiedades', 'solicitar_cita', 'consultar_historial']),
    )
    expect(cfg.catalog.list_url).toMatch(/\/p\/[a-z0-9-]+$/)
    expect(cfg.catalog.property_url).toMatch(/\/p\/[a-z0-9-]+\/propiedades\/\{id\}$/)
    expect(cfg.nodes.hours.team_hours.timezone).toBe('America/Bogota')
    expect(req.tenant_profile).toMatchObject({
      name: 'Caliente Brisas',
      timezone: 'America/Bogota',
      working_hours: { start: '08:00', end: '18:00' },
    })
    expect(req.tenant_profile?.privacy_policy_url).toMatch(/\/privacy$/)
    expect(req.conversation.first_contact).toBe(true)
    expect(req.conversation.privacy_notice_sent).toBe(false)
    // El token del turno lleva el plazo de la API.
    expect(typeof req.turn_token).toBe('string')
  })

  it('lleva la publicada y publicar se aplica en el SIGUIENTE mensaje, sin reiniciar', async () => {
    const v1 = (await A.client.get<AssistantState>('/v1/assistant')).body.data.published
    const first = await turn(A, 'Hola')
    expect(first.assistant_config?.version).toEqual({ id: v1?.id, number: 1, mode: 'published' })
    expect(first.assistant_config?.limits.max_properties).toBe(3)
    expect(first.assistant_config?.tools).toContain('solicitar_cita')

    const v2 = await publish(A.client, 'search', { max_properties: 2 }, 'Dos propiedades')
    // Apagar Agendamiento quita sus herramientas (y Recordatorios se apaga solo).
    const v3 = await publish(A.client, 'scheduling', { enabled: false }, 'Sin agenda por ahora')
    expect(v3.published?.number).toBe(3)
    expect(assistantConfigCache.has(v2.published?.id ?? '')).toBe(false)

    const next = await turn(A, 'quiero ver opciones')
    expect(next.assistant_config?.version).toEqual({
      id: v3.published?.id,
      number: 3,
      mode: 'published',
    })
    expect(next.assistant_config?.limits.max_properties).toBe(2)
    expect(next.assistant_config?.tools).not.toContain('solicitar_cita')
    expect(next.assistant_config?.tools).not.toContain('consultar_disponibilidad')
    expect(next.assistant_config?.tools).toContain('crear_escalacion')
    expect(next.assistant_config?.nodes.reminders.enabled).toBe(false)
    expect(next.conversation.first_contact).toBe(false)
  })

  it('aislamiento: B nunca recibe la configuración de A (ni con la caché caliente)', async () => {
    const req = await turn(B, 'Hola de nuevo')
    expect(req.tenant.id).toBe(B.tenantId)
    expect(req.assistant_config?.version.mode).toBe('default')
    expect(req.assistant_config?.limits.max_properties).toBe(3)
    expect(req.assistant_config?.tools).toContain('solicitar_cita')
    expect(JSON.stringify(req)).not.toContain(A.tenantId)
  })

  it('"Nunca decir" con bloqueo quita la oración antes de enviar (y la traza queda)', async () => {
    await publish(
      A.client,
      'rules',
      { never_say: [{ text: 'descuento especial', block_in_output: true }] },
      'Sin descuentos',
    )
    reply = () => ({ reply_text: 'Hola. Hoy hay un Descuento Especial. ¿Te muestro opciones?' })
    await turn(A, 'algo en promoción?')
    expect(provider.texts().at(-1)).toBe('Hola. ¿Te muestro opciones?')
    const [log] = await t.admin<{ details: { reason: string } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'output_filter' order by logged_at desc limit 1`
    expect(log?.details.reason).toBe('never_say')
  })

  it('instrucciones y saludo se editan en el módulo (Reglas/Bienvenida) y llegan al siguiente turno', async () => {
    await publish(
      A.client,
      'rules',
      { extra_instructions: 'Atiende solo en Medellín' },
      'Solo Medellín',
    )
    const after = await publish(
      A.client,
      'welcome',
      { greeting_guide: 'Hola, soy Sofi de Andes' },
      'Saludo de Sofi',
    )
    const req = await turn(A, 'hola?')
    expect(req.assistant_config?.version.number).toBe(after.published?.number)
    expect(req.assistant_config?.nodes.rules.extra_instructions).toBe('Atiende solo en Medellín')
    expect(req.tenant.bot_prompt).toBe('Atiende solo en Medellín')
    expect(req.tenant_profile?.greeting).toBe('Hola, soy Sofi de Andes')
  })

  it('PATCH /v1/tenant ya no toca el asistente: rechaza botPrompt y bot_greeting (400)', async () => {
    const before = (await A.client.get<AssistantState>('/v1/assistant')).body.data
    for (const body of [
      { botPrompt: 'Otra cosa' },
      { botPrompt: null },
      { settings: { bot_greeting: 'Hola otra vez' } },
      { name: 'Caliente Andes', settings: { bot_enabled: true, bot_greeting: null } },
    ]) {
      const res = await A.client.patch('/v1/tenant', body)
      expect(res.status).toBe(400)
      expect(JSON.stringify(res.body)).toContain(ASSISTANT_FIELDS_MOVED_MESSAGE)
    }
    const after = (await A.client.get<AssistantState>('/v1/assistant')).body.data
    expect(after.published?.number).toBe(before.published?.number)
    expect(after.draftRevision).toBe(before.draftRevision)
    expect(after.draft.nodes.rules.extra_instructions).toBe('Atiende solo en Medellín')
  })
})

describe('consumo de la IA ', () => {
  it('cada turno deja su fila con la versión y suma el mes; el endpoint los totaliza', async () => {
    reply = () => ({
      usage: {
        tokens_in: 1000,
        tokens_out: 50,
        tokens_thought: 7,
        tokens_cached: 300,
        model: 'gemini-x',
        rounds: 2,
        tool_calls: 1,
        duration_ms: 900,
        deadline_hit: false,
      },
      tool_trace: [{ name: 'buscar_propiedades', success: true }],
    })
    const req = await turn(A, 'consumo por favor')
    const [row] = await t.admin<
      {
        source: string
        config_version_number: number
        tokens_in: number
        tokens_cached: number
        tools: string[]
        outcome: string
        lead_id: string | null
      }[]
    >`select source, config_version_number, tokens_in, tokens_cached, tools, outcome, lead_id
      from public.ai_usage_turns where tenant_id = ${A.tenantId} and model = 'gemini-x'`
    expect(row).toMatchObject({
      source: 'whatsapp',
      config_version_number: req.assistant_config?.version.number,
      tokens_in: 1000,
      tokens_cached: 300,
      tools: ['buscar_propiedades'],
      outcome: 'ok',
    })
    expect(row?.lead_id).not.toBeNull()

    const res = await A.client.get<AssistantUsage>('/v1/assistant/usage?months=2')
    expect(res.status).toBe(200)
    const usage = assistantUsageSchema.parse(res.body.data)
    expect(usage.months).toHaveLength(2)
    const month = usage.months[0]
    expect(month?.turns).toBe(5)
    const model = month?.byModel.find((m) => m.model === 'gemini-x')
    expect(model).toMatchObject({ turns: 1, tokensIn: 1000, tokensThought: 7, toolCalls: 1 })
    expect(month?.bySource.map((s) => s.source)).toEqual(['whatsapp'])

    // B solo ve lo suyo.
    const b = assistantUsageSchema.parse(
      (await B.client.get<AssistantUsage>('/v1/assistant/usage')).body.data,
    )
    expect(b.months[0]?.byModel.some((m) => m.model === 'gemini-x')).toBe(false)
    expect(b.months[0]?.turns).toBe(2)
  })

  it('app_user no puede escribir el consumo (lo registra solo el sistema)', async () => {
    const r = await t.deps.data
      .withTenant({ tenantId: A.tenantId, userId: null, role: 'admin' }, (tx) =>
        tx.execute(
          sql`insert into public.ai_usage_turns (tenant_id, source, outcome)
              values (${A.tenantId}::uuid, 'test', 'ok')`,
        ),
      )
      .then(
        () => 'ok',
        (e: { code?: string; cause?: { code?: string } }) => e.cause?.code ?? e.code,
      )
    expect(r).toBe('42501')
  })
})
