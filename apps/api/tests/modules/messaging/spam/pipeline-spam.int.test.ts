import type { AssistantState } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../../src/integrations/testing'
import type { InboundMessage } from '../../../../src/integrations/whatsapp'
import { serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * Spam de contenido en el pipeline de entrada: el spam evidente se marca SIN gastar el
 * turno de la IA (pausa `spam`, nota interna, sin escalación, `leads.spam_at`, fuera de las
 * métricas); lo dudoso llega a la IA con la pista; un cliente real (enlace de Instagram, mayúsculas,
 * número extranjero) nunca se marca; si un marcado escribe con interés inmobiliario claro se
 * reactiva solo; y el nodo Reglas lo apaga. Dos inmobiliarias: nada se cruza.
 */

let t: TestApp
let A: { tenantId: string; channelId: string }
let B: { tenantId: string; channelId: string }
let adminA: Client
let seq = 0
const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()

const PREMIO =
  '🎉 FELICIDADES!! Ganaste un premio de $5.000.000 en nuestro sorteo. Reclama tu premio aquí 👉 bit.ly/premio-col'

function msg(tenant: typeof A, from: string, text: string): InboundMessage {
  seq++
  return {
    tenantId: tenant.tenantId,
    channelId: tenant.channelId,
    provider: 'evolution',
    from,
    replyTo: from.slice(1),
    messageId: `SPAM-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Remitente',
    timestamp: new Date(),
  }
}

async function receive(tenant: typeof A, from: string, text: string) {
  clock.advance(20_000)
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, {
    ...serializeInbound(msg(tenant, from, text)),
  })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

async function flushReplies() {
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

async function state(tenantId: string, phone: string) {
  const [row] = await t.admin<
    {
      conv: string
      bot_paused: boolean
      bot_paused_reason: string | null
      spam: Record<string, unknown> | null
      spam_at: Date | null
      spam_cleared_at: Date | null
    }[]
  >`select c.id as conv, c.bot_paused, c.bot_paused_reason, c.context->'spam' as spam,
      l.spam_at, l.spam_cleared_at
    from public.conversations c join public.leads l on l.id = c.lead_id
    where c.tenant_id = ${tenantId} and l.phone = ${phone}
    order by c.created_at desc limit 1`
  return row
}

async function notes(tenantId: string, phone: string) {
  const rows = await t.admin<{ content: string }[]>`
    select m.content from public.messages m
    join public.conversations c on c.id = m.conversation_id
    join public.leads l on l.id = c.lead_id
    where c.tenant_id = ${tenantId} and l.phone = ${phone} and m.role = 'system'
    order by m.created_at, m.id`
  return rows.map((r) => r.content)
}

/** Lo que le escribimos (texto, archivos u opciones; sin suscripciones de presencia). */
const sentTo = (phone: string) =>
  provider.sent.filter(
    (s) =>
      ['text', 'media', 'options'].includes(s.kind) &&
      s.to.replace(/\D/g, '') === phone.replace(/\D/g, ''),
  )
const runsFor = (phone: string) => ai.runs.filter((r) => r.lead?.phone === phone)

let phoneSeq = 0
const newPhone = (prefix = '+57300219') => `${prefix}${String(1000 + ++phoneSeq).padStart(4, '0')}`

async function publishRules(values: Record<string, unknown>) {
  const st = (await adminA.get<AssistantState>('/v1/assistant')).body.data
  const saved = await adminA.patch<AssistantState>('/v1/assistant/draft/nodes/rules', {
    expectedRevision: st.draftRevision,
    values,
  })
  expect(saved.status).toBe(200)
  const pub = await adminA.post<AssistantState>('/v1/assistant/publish', {
    expectedRevision: saved.body.data.draftRevision,
    note: 'spam',
  })
  expect(pub.status).toBe(200)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
  adminA = a.client
  B = { tenantId: b.tenantId, channelId: await connectDefaultChannel(t, b.tenantId) }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  ai.runs.splice(0)
  t.queue.clear()
  clock.set(new Date())
})

describe('spam evidente: se marca sin gastar la IA', () => {
  it('premio con enlace acortado → pausa `spam`, nota interna, sin escalar, nada sale', async () => {
    const p = newPhone()
    await receive(A, p, PREMIO)
    await flushReplies()
    const s = await state(A.tenantId, p)
    expect(s).toMatchObject({ bot_paused: true, bot_paused_reason: 'spam' })
    expect(s?.spam).toMatchObject({ active: true, category: 'scam', source: 'detector' })
    expect(s?.spam_at).not.toBeNull()
    expect(runsFor(p)).toHaveLength(0)
    // Solo el aviso de privacidad pudo salir antes del filtro; ninguna respuesta del asistente.
    expect(sentTo(p).filter((x) => !/privacidad/i.test(x.text ?? ''))).toEqual([])
    const n = await notes(A.tenantId, p)
    expect(n.some((x) => /spam/i.test(x) && /No es spam/.test(x))).toBe(true)
    const esc = await t.admin`select 1 from public.escalations e join public.leads l
      on l.id = e.lead_id where l.phone = ${p}`
    expect(esc).toHaveLength(0)
    const logs = await t.admin<{ status: string; details: { reason: string } }[]>`
      select status, details from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'spam_check' and details->>'reason' = 'spam'`
    expect(logs.length).toBeGreaterThanOrEqual(1)
  })

  it('sigue escribiendo sin interés inmobiliario → sigue callado y sin avisos al asesor', async () => {
    const p = newPhone()
    await receive(A, p, PREMIO)
    provider.clear()
    await receive(A, p, '¿Ya reclamaste tu premio? Quedan pocas horas')
    await flushReplies()
    expect((await state(A.tenantId, p))?.bot_paused_reason).toBe('spam')
    expect(runsFor(p)).toHaveLength(0)
    expect(sentTo(p)).toHaveLength(0)
  })

  it('no cuenta en las métricas de clientes (VERIFIED_LEAD_SQL)', async () => {
    const p = newPhone()
    await receive(A, p, PREMIO)
    const [row] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.leads where tenant_id = ${A.tenantId} and phone = ${p}
        and lead_since is not null and verified_at is not null and spam_at is null`
    expect(row?.n).toBe(0)
  })

  it('la otra inmobiliaria no se entera (el mismo número es otro lead allá)', async () => {
    const p = newPhone()
    await receive(A, p, PREMIO)
    await receive(B, p, 'hola, busco apartamento en arriendo en Envigado')
    await flushReplies()
    expect((await state(B.tenantId, p))?.bot_paused).toBe(false)
    expect((await state(B.tenantId, p))?.spam_at).toBeNull()
  })
})

describe('clientes reales y dudosos', () => {
  it.each([
    [
      'enlace de Instagram de nuestro apto',
      'Hola vi este apto en su instagram https://www.instagram.com/p/C8xYz12abc/ sigue disponible?',
    ],
    [
      'mayúsculas y jerga',
      'BUENAS!!! PARCE NECESITO UN APTO EN ARRIENDO YA, CUANTO VALE EL DE 3 ALCOBAS??? 🔥🔥🔥',
    ],
  ])('%s → el Empleado IA responde', async (_n, text) => {
    const p = newPhone()
    await receive(A, p, text)
    await flushReplies()
    expect((await state(A.tenantId, p))?.bot_paused).toBe(false)
    expect(runsFor(p).length).toBeGreaterThanOrEqual(1)
    expect(runsFor(p)[0]?.context.spam_check ?? null).toBeNull()
  })

  it('número extranjero que quiere comprar → responde (sin pista de spam)', async () => {
    const p = newPhone('+1305555')
    await receive(A, p, "Hi! I'm interested in buying an apartment in Medellín, quiero comprar")
    await flushReplies()
    expect((await state(A.tenantId, p))?.bot_paused).toBe(false)
    expect(runsFor(p)).toHaveLength(1)
  })

  it('dudoso (vende seguidores) → la IA decide con la pista de las señales', async () => {
    const p = newPhone()
    await receive(A, p, 'Vendo seguidores reales para Instagram, 1000 por $20.000. ¿Te interesa?')
    await flushReplies()
    expect((await state(A.tenantId, p))?.bot_paused).toBe(false)
    const run = runsFor(p)[0]
    expect(run?.context.spam_check).toMatchObject({ category: 'promotion' })
    expect(run?.context.spam_check?.signals.join(' ')).toMatch(/seguidores/)
    // La herramienta está disponible (detector encendido por defecto).
    expect(run?.assistant_config?.tools).toContain('marcar_spam')
  })
})

describe('reactivación y ajustes', () => {
  it('marcado que escribe con interés inmobiliario claro → se reactiva solo y responde', async () => {
    const p = newPhone()
    await receive(A, p, PREMIO)
    await receive(
      A,
      p,
      'Perdón, me equivoqué. Quiero comprar un apartamento de 3 habitaciones, ¿cuánto vale el de Laureles?',
    )
    await flushReplies()
    const s = await state(A.tenantId, p)
    expect(s?.bot_paused).toBe(false)
    expect(s?.spam_at).toBeNull()
    expect(s?.spam).toMatchObject({ active: false, cleared_by: 'auto' })
    expect((await notes(A.tenantId, p)).some((x) => /Quité la marca de spam/.test(x))).toBe(true)
    expect(runsFor(p)).toHaveLength(1)
  })

  it('apagado en el nodo Reglas → no marca (y la IA no recibe la herramienta)', async () => {
    await publishRules({ spam_protection: false })
    try {
      const p = newPhone()
      await receive(A, p, PREMIO)
      await flushReplies()
      expect((await state(A.tenantId, p))?.bot_paused).toBe(false)
      const run = runsFor(p)[0]
      expect(run?.assistant_config?.tools).not.toContain('marcar_spam')
      // Los ajustes del detector no viajan a la IA.
      expect(run?.assistant_config?.nodes.rules).not.toHaveProperty('spam_protection')
    } finally {
      await publishRules({ spam_protection: true, spam_sensitivity: 'medium' })
    }
  })

  it('sensibilidad baja: lo que en media es evidente pasa a la IA', async () => {
    await publishRules({ spam_sensitivity: 'low' })
    try {
      const p = newPhone()
      await receive(A, p, 'Felicidades has sido seleccionado, reclama tu bono aquí')
      await flushReplies()
      expect((await state(A.tenantId, p))?.bot_paused).toBe(false)
      expect(runsFor(p)[0]?.context.spam_check).toBeTruthy()
    } finally {
      await publishRules({ spam_sensitivity: 'medium' })
    }
  })
})
