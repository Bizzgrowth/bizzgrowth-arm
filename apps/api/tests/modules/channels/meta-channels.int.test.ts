import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  IGSID,
  ig,
  messenger,
  OUR_APP_ID,
  PAGE_ID,
  PSID,
} from '../../../src/integrations/meta-messaging/fixtures'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  fakeAi,
  fakeFetch,
  jsonResponse,
  type RecordedRequest,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { signMetaBody } from '../../../src/integrations/whatsapp'
import { outboxHandlers } from '../../../src/jobs/outbox'
import { noticeAppointmentConfirmed } from '../../../src/modules/messaging/appointments'
import { withinContactHours } from '../../../src/modules/messaging/contact-hours'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Instagram Direct y Messenger de punta a punta con el proveedor REAL contra un Graph simulado:
 * conectar (verificación de credenciales + suscripción), webhook firmado y verificado, mismo
 * pipeline (lead por IGSID sin teléfono, IA con memoria del lead, respuesta por el Send API),
 * echo (propio vs. persona desde la app), reacciones, aislamiento entre 2 tenants y entre
 * canales, ventana de 24 h / HUMAN_AGENT y avisos fuera de ventana.
 */

const IG_A = '17841400000000001' // = fixtures IG_ACCOUNT
const IG_B = '17841400000000002'
const TOKEN_A = `IGAA${'a'.repeat(60)}`
const TOKEN_B = `IGAA${'b'.repeat(60)}`
const PAGE_TOKEN = `EAAB${'p'.repeat(60)}`
const IG_SECRET = 'ig-app-secret-123'
const META_SECRET = 'meta-app-secret-123'
const PROP_ID = '0b8a8a4e-0000-4000-8000-0000000000a1'
const H = 3600_000
/**
 * Primera hora desde `from` en la que la Ley 2300 deja escribirle al cliente (lun–vie 7–19 h,
 * sáb 8–15 h en Bogotá). Sin esto, la prueba del aviso fuera de 24 h fallaba según la hora a la
 * que se corriera: de noche el aviso se bloquea por horario antes de llegar a la ventana de 24 h.
 */
function nextContactHour(from: Date): Date {
  let at = from
  for (
    let i = 0;
    i < 24 * 8 && !withinContactHours(at, { timeZone: 'America/Bogota', country: 'CO' });
    i++
  ) {
    at = new Date(at.getTime() + H)
  }
  return at
}

const graphState = { outsideWindow: false, rejectWebp: true, counter: 0 }
const graph = fakeFetch(
  (r) => {
    if (!r.url.includes('/me?fields=')) return null
    const auth = r.headers.authorization ?? ''
    if (auth.includes(TOKEN_A))
      return jsonResponse({ user_id: IG_A, username: 'inmo_a', name: 'Inmo A' })
    if (auth.includes(TOKEN_B))
      return jsonResponse({ user_id: IG_B, username: 'inmo_b', name: 'Inmo B' })
    return jsonResponse({ error: { code: 190, message: 'Invalid OAuth access token' } }, 400)
  },
  (r) =>
    r.url.includes(`/${PAGE_ID}?fields=id,name`)
      ? jsonResponse({ id: PAGE_ID, name: 'Andina Propiedades' })
      : null,
  (r) => (r.url.includes('/subscribed_apps') ? jsonResponse({ success: true }) : null),
  (r) =>
    r.url.includes(`/${IGSID}?fields=name,username`)
      ? jsonResponse({ name: 'Laura Gómez', username: 'laura.g' })
      : null,
  (r) =>
    r.url.includes(`/${PSID}?fields=first_name,last_name`)
      ? jsonResponse({ first_name: 'Pedro', last_name: 'Páez' })
      : null,
  (r) => {
    if (!r.url.endsWith('/messages')) return null
    const body = r.json as { message?: { attachment?: { payload?: { url?: string } } } }
    if (graphState.outsideWindow && !(r.json as { sender_action?: string }).sender_action) {
      return jsonResponse(
        {
          error: {
            code: 10,
            error_subcode: 2534022,
            message: 'This message is sent outside of allowed window.',
          },
        },
        400,
      )
    }
    const url = body.message?.attachment?.payload?.url ?? ''
    if (graphState.rejectWebp && url.endsWith('.webp')) {
      return jsonResponse(
        { error: { code: 100, error_subcode: 2018008, message: 'Failed to fetch' } },
        400,
      )
    }
    return jsonResponse({ recipient_id: 'x', message_id: `m_${++graphState.counter}` })
  },
  (r) =>
    r.url.startsWith('https://lookaside.fbsbx.com/')
      ? new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]), {
          headers: { 'content-type': 'image/jpeg' },
        })
      : null,
)

const clock = testClock()
let aiReply: ((text: string) => Record<string, unknown>) | null = null
const ai = fakeAi((req) => aiReply?.(req.inbound.text) ?? {})

let t: TestApp
let A: { client: Client; tenantId: string; igChannel: string; verifyToken: string }
let B: { client: Client; tenantId: string; igChannel: string; pageChannel: string }

const sends = () =>
  graph.calls.filter(
    (c) => c.url.endsWith('/messages') && !(c.json as { sender_action?: string }).sender_action,
  )
const sentTexts = () =>
  sends()
    .map((c) => (c.json as { message?: { text?: string } }).message?.text)
    .filter((x): x is string => Boolean(x))

async function post(path: string, body: unknown, secret: string) {
  const raw = JSON.stringify(body)
  return t.app.request(path, {
    method: 'POST',
    body: raw,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': signMetaBody(raw, secret),
    },
  })
}

async function runInbound() {
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}
async function runReplies() {
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

async function igLead(tenantId: string, user = IGSID) {
  const [row] = await t.admin<
    {
      id: string
      phone: string | null
      channel: string
      source: string
      name: string | null
      channel_handle: string | null
      contact_channel_id: string | null
      notes: string | null
    }[]
  >`select id, phone, channel, source, name, channel_handle, contact_channel_id, notes from public.leads
    where tenant_id = ${tenantId} and channel_user_id = ${user}`
  return row ?? null
}

async function messagesOf(leadId: string) {
  return t.admin<
    { role: string; content: string; human_via_provider: boolean; delivery_status: string | null }[]
  >`
    select m.role, m.content, m.human_via_provider, m.delivery_status from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where c.lead_id = ${leadId} order by m.created_at`
}

beforeAll(async () => {
  t = await buildTestApp({
    fetch: graph.fetch,
    realProviders: true,
    ai,
    clock,
    env: {
      INSTAGRAM_APP_SECRET: IG_SECRET,
      META_APP_SECRET: META_SECRET,
      META_APP_ID: OUR_APP_ID,
      META_WEBHOOK_VERIFY_TOKEN: 'shared-verify-token-123',
    },
  })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = { client: a.client, tenantId: a.tenantId, igChannel: '', verifyToken: '' }
  B = { client: b.client, tenantId: b.tenantId, igChannel: '', pageChannel: '' }
  // las dos fotos elegidas para el asistente (lo que sale por el chat).
  await t.admin`insert into public.properties (id, tenant_id, title, property_type, operation_type, price, city, state, zone, images, assistant_media)
    values (${PROP_ID}, ${A.tenantId}, 'Apto Laureles 3 alcobas', 'apartment', 'rent', 2500000, 'Medellín', 'Antioquia', 'Laureles',
      array['/media/seed/apto-1.webp', '/media/seed/apto-2.jpg'], array['/media/seed/apto-1.webp', '/media/seed/apto-2.jpg'])`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  graphState.outsideWindow = false
  ai.runs.splice(0)
  aiReply = null
})

describe('conectar Instagram y Messenger (Configuración → Canales)', () => {
  it('crear + conectar Instagram: verifica GET /me, suscribe la cuenta y devuelve el verify token', async () => {
    const created = await A.client.post<{ id: string; channelType: string; provider: string }>(
      '/v1/channels',
      {
        provider: 'instagram',
      },
    )
    expect(created.status).toBe(201)
    expect(created.body.data).toMatchObject({ channelType: 'instagram', provider: 'instagram' })
    A.igChannel = created.body.data.id
    const res = await A.client.post<{ status: string; verifyToken: string; webhookUrl: string }>(
      `/v1/channels/${A.igChannel}/connect`,
      { provider: 'instagram', accessToken: TOKEN_A },
    )
    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('connected')
    expect(res.body.data.webhookUrl).toBe(
      `http://localhost:5180/api/webhooks/instagram/${A.igChannel}`,
    )
    A.verifyToken = res.body.data.verifyToken
    expect(A.verifyToken.length).toBeGreaterThan(20)
    const sub = graph.calls.find((c) =>
      c.url.includes(`/${IG_A}/subscribed_apps`),
    ) as RecordedRequest
    expect(sub.method).toBe('POST')
    const list = await A.client.get<{
      items: { id: string; accountHandle: string | null; externalId: string }[]
    }>('/v1/channels')
    expect(list.body.data.items.find((c) => c.id === A.igChannel)).toMatchObject({
      accountHandle: '@inmo_a',
      externalId: IG_A,
    })
  })

  it('/v1/whatsapp/channels no ve el canal de Instagram (mismo 404 que inexistente)', async () => {
    const wa = await A.client.get<{ items: { id: string }[] }>('/v1/whatsapp/channels')
    expect(wa.body.data.items.map((c) => c.id)).not.toContain(A.igChannel)
    const st = await A.client.get(`/v1/whatsapp/channels/${A.igChannel}/status`)
    expect(st.status).toBe(404)
  })

  it('token inválido → 400 con mensaje y canal en error; "Probar" informa el fallo', async () => {
    const c = await B.client.post<{ id: string }>('/v1/channels', { provider: 'instagram' })
    B.igChannel = c.body.data.id
    const bad = await B.client.post(`/v1/channels/${B.igChannel}/connect`, {
      provider: 'instagram',
      accessToken: `IGAA${'z'.repeat(60)}`,
    })
    expect(bad.status).toBe(400)
    const ok = await B.client.post<{ status: string }>(`/v1/channels/${B.igChannel}/connect`, {
      provider: 'instagram',
      accessToken: TOKEN_B,
    })
    expect(ok.body.data.status).toBe('connected')
    const verify = await B.client.post<{ ok: boolean; account: string }>(
      `/v1/channels/${B.igChannel}/verify`,
      {},
    )
    expect(verify.body.data).toMatchObject({ ok: true, account: '@inmo_b' })
  })

  it('la misma cuenta de Instagram no se conecta en dos tenants (409)', async () => {
    const c = await B.client.post<{ id: string }>('/v1/channels', {
      provider: 'instagram',
      name: 'Duplicado',
    })
    const dup = await B.client.post(`/v1/channels/${c.body.data.id}/connect`, {
      provider: 'instagram',
      accessToken: TOKEN_A,
    })
    expect(dup.status).toBe(409)
    const del = await B.client.del(`/v1/channels/${c.body.data.id}`)
    expect(del.status).toBe(200)
  })

  it('Messenger: página + token de página', async () => {
    const c = await B.client.post<{ id: string; channelType: string }>('/v1/channels', {
      provider: 'messenger',
    })
    expect(c.body.data.channelType).toBe('messenger')
    B.pageChannel = c.body.data.id
    const res = await B.client.post<{ status: string }>(`/v1/channels/${B.pageChannel}/connect`, {
      provider: 'messenger',
      pageId: PAGE_ID,
      accessToken: PAGE_TOKEN,
      verifyToken: 'page-verify-token-1',
    })
    expect(res.body.data.status).toBe('connected')
    expect(graph.calls.some((c) => c.url.includes(`/${PAGE_ID}/subscribed_apps`))).toBe(true)
  })
})

describe('webhook: verificación y firma', () => {
  it('GET de suscripción: token del canal → challenge; otro → 403; URL compartida con META_WEBHOOK_VERIFY_TOKEN', async () => {
    const ok = await t.app.request(
      `/webhooks/instagram/${A.igChannel}?hub.mode=subscribe&hub.verify_token=${A.verifyToken}&hub.challenge=1158201444`,
    )
    expect(ok.status).toBe(200)
    expect(await ok.text()).toBe('1158201444')
    const bad = await t.app.request(
      `/webhooks/instagram/${A.igChannel}?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=1`,
    )
    expect(bad.status).toBe(403)
    const shared = await t.app.request(
      '/webhooks/messenger?hub.mode=subscribe&hub.verify_token=shared-verify-token-123&hub.challenge=77',
    )
    expect(await shared.text()).toBe('77')
  })

  it('POST sin firma o con firma de otro secreto → 401 y nada encolado', async () => {
    t.queue.clear()
    const raw = JSON.stringify(ig.text())
    const none = await t.app.request(`/webhooks/instagram/${A.igChannel}`, {
      method: 'POST',
      body: raw,
    })
    expect(none.status).toBe(401)
    const other = await post(`/webhooks/instagram/${A.igChannel}`, ig.text(), 'otro-secreto')
    expect(other.status).toBe(401)
    expect(t.queue.pending).toHaveLength(0)
  })

  it('URL del canal: solo los eventos de SU cuenta (otra cuenta de la misma app se ignora)', async () => {
    t.queue.clear()
    const other = { object: 'instagram', entry: [{ ...ig.text().entry[0], id: IG_B }] }
    const res = await post(`/webhooks/instagram/${A.igChannel}`, other, IG_SECRET)
    expect(((await res.json()) as { data: { received: number } }).data.received).toBe(0)
    expect(t.queue.pending).toHaveLength(0)
  })
})

describe('pipeline: el mismo flujo de WhatsApp para Instagram', () => {
  it('texto → lead por IGSID sin teléfono (perfil de Meta) → IA del lead → respuesta por el Send API', async () => {
    aiReply = () => ({
      reply_text:
        'Tengo esta opción en Laureles:\n🏠 *Apto Laureles 3 alcobas*\n💰 $2.500.000 COP\n¿Te gustaría visitarlo?',
      media: [
        {
          property_id: PROP_ID,
          urls: ['/media/seed/apto-1.webp', '/media/seed/apto-2.jpg'],
          type: 'image',
        },
      ],
      context_update: {
        shown_property_ids: [PROP_ID],
        shown_properties: [{ id: PROP_ID, title: 'Apto Laureles 3 alcobas' }],
        media_sent: [PROP_ID],
      },
    })
    const res = await post(
      `/webhooks/instagram/${A.igChannel}`,
      ig.text('Hola, ¿tienen apartamentos en Laureles?'),
      IG_SECRET,
    )
    expect(res.status).toBe(200)
    await runInbound()
    const lead = await igLead(A.tenantId)
    expect(lead).toMatchObject({
      phone: null,
      channel: 'instagram',
      source: 'instagram',
      name: 'Laura Gómez',
      channel_handle: '@laura.g',
      contact_channel_id: A.igChannel,
    })
    graph.calls.splice(0)
    await runReplies()
    expect(ai.runs).toHaveLength(1)
    const req = ai.runs[0]
    expect(req?.channel).toEqual({ type: 'instagram', has_phone: false, handle: '@laura.g' })
    expect(req?.lead?.phone).toBeNull()
    expect(req?.inbound.text).toBe('Hola, ¿tienen apartamentos en Laureles?')
    // "Escribiendo…" + texto sin formato de WhatsApp, a ESE IGSID por la cuenta de A.
    const typing = graph.calls.find(
      (c) => (c.json as { sender_action?: string }).sender_action === 'typing_on',
    )
    expect(typing?.url).toBe(`https://graph.instagram.com/v25.0/${IG_A}/messages`)
    const first = sends()[0]
    expect(first?.json).toMatchObject({ recipient: { id: IGSID }, messaging_type: 'RESPONSE' })
    expect(sentTexts()[0]).toContain('🏠 Apto Laureles 3 alcobas')
    expect(sentTexts()[0]).not.toContain('*')
    // Foto JPG enviada como adjunto; la WebP ni se intenta (Instagram solo acepta PNG/JPEG) →
    // enlace a la ficha (no se pierde).
    const attachments = sends()
      .map((c) => (c.json as { message?: { attachment?: { payload: { url: string } } } }).message)
      .filter((m) => m?.attachment)
      .map((m) => m?.attachment?.payload.url ?? '')
    expect(attachments).toHaveLength(1)
    expect(attachments[0]).toMatch(/apto-2\.jpg$/)
    expect(sentTexts().some((x) => x.includes(`/propiedades/${PROP_ID}`))).toBe(true)
    const msgs = await messagesOf(lead?.id ?? '')
    expect(msgs.map((m) => m.role)).toEqual(expect.arrayContaining(['user', 'assistant']))
  })

  it('echo del propio asistente se ignora; echo escrito en la app de Instagram → asesor + bot en pausa', async () => {
    const lead = await igLead(A.tenantId)
    const before = (await messagesOf(lead?.id ?? '')).length
    const own = sentTexts()[0] ?? ''
    // Sin `app_id` y con un id que no se guardó: se reconoce por el texto COMPLETO de lo enviado
    // (nunca por un pedazo; los trozos de un texto largo, en own-echo.test.ts).
    await post(`/webhooks/instagram/${A.igChannel}`, ig.echo(own, 'mid-echo-own'), IG_SECRET)
    await runInbound()
    expect((await messagesOf(lead?.id ?? '')).length).toBe(before)

    await post(
      `/webhooks/instagram/${A.igChannel}`,
      ig.echo('Hola Laura, soy Caro del equipo 👋', 'mid-echo-human'),
      IG_SECRET,
    )
    await runInbound()
    const msgs = await messagesOf(lead?.id ?? '')
    expect(msgs.at(-1)).toMatchObject({
      role: 'assistant',
      human_via_provider: true,
      delivery_status: 'sent',
    })
    const [conv] = await t.admin<{ bot_paused: boolean; bot_paused_reason: string }[]>`
      select bot_paused, bot_paused_reason from public.conversations where lead_id = ${lead?.id ?? ''}`
    expect(conv).toMatchObject({ bot_paused: true, bot_paused_reason: 'agent_reply' })
    // En el panel aparece como mensaje de un asesor.
    const convs = await A.client.get<{ items: { id: string }[] }>(
      `/v1/leads/${lead?.id}/conversations`,
    )
    const page = await A.client.get<{ items: { author: string; humanViaProvider: boolean }[] }>(
      `/v1/conversations/${convs.body.data.items[0]?.id}/messages`,
    )
    expect(page.body.data.items.at(-1)).toMatchObject({ author: 'agent', humanViaProvider: true })
    await t.admin`update public.conversations set bot_paused = false, bot_paused_reason = null where lead_id = ${lead?.id ?? ''}`
  })

  it('reacción ❤️: solo traza, ni mensaje ni IA', async () => {
    const lead = await igLead(A.tenantId)
    const before = (await messagesOf(lead?.id ?? '')).length
    await post(`/webhooks/instagram/${A.igChannel}`, ig.reaction('react'), IG_SECRET)
    await runInbound()
    await runReplies()
    expect((await messagesOf(lead?.id ?? '')).length).toBe(before)
    expect(ai.runs).toHaveLength(0)
  })

  it('mención en historia: se registra sin respuesta automática', async () => {
    const lead = await igLead(A.tenantId)
    await post(`/webhooks/instagram/${A.igChannel}`, ig.storyMention(), IG_SECRET)
    await runInbound()
    await runReplies()
    const msgs = await messagesOf(lead?.id ?? '')
    expect(msgs.at(-1)?.content).toContain('mencionó a la inmobiliaria en su historia')
    expect(ai.runs).toHaveLength(0)
  })

  it('respuesta a una historia: llega a la IA con su contexto', async () => {
    await post(`/webhooks/instagram/${A.igChannel}`, ig.storyReply('¿Cuánto vale?'), IG_SECRET)
    await runInbound()
    await runReplies()
    expect(ai.runs[0]?.inbound.text).toContain(
      '[Respondiendo a una historia de Instagram de la inmobiliaria]',
    )
    expect(ai.runs[0]?.inbound.text).toContain('¿Cuánto vale?')
  })

  it('reintento de Meta (mismo mid) → dedup', async () => {
    const body = ig.text('Repetido', 'mid-dup-1')
    await post(`/webhooks/instagram/${A.igChannel}`, body, IG_SECRET)
    await post(`/webhooks/instagram/${A.igChannel}`, body, IG_SECRET)
    await runInbound()
    const lead = await igLead(A.tenantId)
    const repeated = (await messagesOf(lead?.id ?? '')).filter((m) => m.content === 'Repetido')
    expect(repeated).toHaveLength(1)
    await runReplies()
  })
})

describe('aislamiento entre tenants y canales', () => {
  it('mismo IGSID en la cuenta de B (webhook compartido) → lead aparte en B; A no cambia', async () => {
    const leadA = await igLead(A.tenantId)
    const countA = (await messagesOf(leadA?.id ?? '')).length
    const toB = { object: 'instagram', entry: [{ ...ig.text('Hola B').entry[0], id: IG_B }] }
    const res = await post('/webhooks/instagram', toB, IG_SECRET)
    expect(((await res.json()) as { data: { received: number } }).data.received).toBe(1)
    await runInbound()
    await runReplies()
    const leadB = await igLead(B.tenantId)
    expect(leadB?.id).toBeTruthy()
    expect(leadB?.id).not.toBe(leadA?.id)
    expect(leadB?.contact_channel_id).toBe(B.igChannel)
    expect((await messagesOf(leadA?.id ?? '')).length).toBe(countA)
    // B respondió por SU cuenta, nunca por la de A.
    const last = sends().at(-1)
    expect(last?.url).toBe(`https://graph.instagram.com/v25.0/${IG_B}/messages`)
    // A no ve el lead de B.
    const other = await A.client.get(`/v1/leads/${leadB?.id}`)
    expect(other.status).toBe(404)
  })

  it('cuenta desconocida en el webhook compartido → 200 sin encolar', async () => {
    t.queue.clear()
    const unknown = {
      object: 'instagram',
      entry: [{ ...ig.text().entry[0], id: '17841499999999999' }],
    }
    const res = await post('/webhooks/instagram', unknown, IG_SECRET)
    expect(res.status).toBe(200)
    expect(t.queue.pending).toHaveLength(0)
  })

  it('Messenger: PSID → lead de Messenger aparte; echo de nuestra app ignorado y el de la bandeja = asesor', async () => {
    await post(
      `/webhooks/messenger/${B.pageChannel}`,
      messenger.text('Hola, busco casa'),
      META_SECRET,
    )
    await runInbound()
    await runReplies()
    const [lead] = await t.admin<{ id: string; channel: string; name: string }[]>`
      select id, channel, name from public.leads where tenant_id = ${B.tenantId} and channel_user_id = ${PSID}`
    expect(lead).toMatchObject({ channel: 'messenger', name: 'Pedro Páez' })
    expect(sends().at(-1)?.url).toBe(`https://graph.facebook.com/v25.0/${PAGE_ID}/messages`)
    const before = (await messagesOf(lead?.id ?? '')).length
    await post(
      `/webhooks/messenger/${B.pageChannel}`,
      messenger.echoOwnApp('lo que sea'),
      META_SECRET,
    )
    await runInbound()
    expect((await messagesOf(lead?.id ?? '')).length).toBe(before)
    await post(`/webhooks/messenger/${B.pageChannel}`, messenger.echoInbox(), META_SECRET)
    await runInbound()
    expect((await messagesOf(lead?.id ?? '')).at(-1)).toMatchObject({ human_via_provider: true })
  })

  it('un lead de WhatsApp con el mismo teléfono NO se fusiona: update-lead deja nota de posible duplicado', async () => {
    await t.admin`insert into public.leads (tenant_id, phone, name, channel, source)
      values (${A.tenantId}, '+573001234567', 'Laura WhatsApp', 'whatsapp', 'whatsapp')`
    const lead = await igLead(A.tenantId)
    const [conv] = await t.admin<
      { id: string }[]
    >`select id from public.conversations where lead_id = ${lead?.id ?? ''} limit 1`
    const turn = mintTurnToken(
      t.deps.env.APP_ENCRYPTION_KEY,
      { tenantId: A.tenantId, leadId: lead?.id ?? '', conversationId: conv?.id ?? '', phone: '' },
      new Date(),
    )
    const res = await t.app.request('/internal/bot/update-lead', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${'s'.repeat(40)}`,
        'x-tenant-id': A.tenantId,
        'x-bot-turn': turn,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        tenant_id: A.tenantId,
        lead_id: lead?.id,
        contact_phone: '300 123 4567',
      }),
    })
    expect(res.status).toBe(200)
    const after = await igLead(A.tenantId)
    expect(after?.phone).toBe('+573001234567')
    expect(after?.channel).toBe('instagram')
    expect(after?.notes).toContain('Posible mismo cliente que el lead de WhatsApp Laura WhatsApp')
    const same = await t.admin<{ id: string }[]>`
      select id from public.leads where tenant_id = ${A.tenantId} and phone = '+573001234567'`
    expect(same).toHaveLength(2)
    // Con la credencial del turno no se puede tocar otro lead (mismo 404).
    const [wa] = await t.admin<
      { id: string }[]
    >`select id from public.leads where tenant_id = ${A.tenantId} and channel = 'whatsapp'`
    const other = await t.app.request('/internal/bot/update-lead', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${'s'.repeat(40)}`,
        'x-tenant-id': A.tenantId,
        'x-bot-turn': turn,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ tenant_id: A.tenantId, lead_id: wa?.id, name: 'Intruso' }),
    })
    expect(other.status).toBe(404)
  })
})

describe('ventana de 24 h y HUMAN_AGENT', () => {
  const manualReply = async (content: string) => {
    const lead = await igLead(A.tenantId)
    const [conv] = await t.admin<{ id: string }[]>`
      select id from public.conversations where lead_id = ${lead?.id ?? ''} order by created_at desc limit 1`
    const res = await A.client.post<{ id: string }>(`/v1/conversations/${conv?.id}/messages`, {
      content,
      pauseBot: false,
    })
    expect(res.status).toBe(201)
    await outboxHandlers['message.outbound_requested'](t.deps, A.tenantId, {
      conversationId: conv?.id ?? '',
      messageId: res.body.data.id,
    })
    const [row] = await t.admin<{ delivery_status: string }[]>`
      select delivery_status from public.messages where id = ${res.body.data.id}`
    return { status: row?.delivery_status, leadId: lead?.id ?? '' }
  }

  it('< 24 h: respuesta del asesor normal (RESPONSE)', async () => {
    clock.set(new Date(Date.now() + 60_000))
    const r = await manualReply('Te escribo del equipo')
    expect(r.status).toBe('sent')
    expect(sends().at(-1)?.json).toMatchObject({ messaging_type: 'RESPONSE' })
  })

  it('30 h después: el asesor responde con la etiqueta HUMAN_AGENT', async () => {
    clock.set(new Date(Date.now() + 30 * H))
    const r = await manualReply('¿Seguimos con la visita?')
    expect(r.status).toBe('sent')
    expect(sends().at(-1)?.json).toMatchObject({
      messaging_type: 'MESSAGE_TAG',
      tag: 'HUMAN_AGENT',
    })
  })

  it('8 días después: la API responde 409 WINDOW_CLOSED  y el worker tampoco envía', async () => {
    const callsBefore = sends().length
    clock.set(new Date(Date.now() + 8 * 24 * H))
    const lead = await igLead(A.tenantId)
    const [conv] = await t.admin<{ id: string }[]>`
      select id from public.conversations where lead_id = ${lead?.id ?? ''} order by created_at desc limit 1`
    const res = await A.client.post<never>(`/v1/conversations/${conv?.id}/messages`, {
      content: '¿Sigues interesada?',
      pauseBot: false,
    })
    expect(res.status).toBe(409)
    expect(res.body.error).toMatchObject({ code: 'WINDOW_CLOSED', details: { action: 'wait' } })
    // Un envío ya en cola (guardado antes de cerrarse la ventana) queda failed con la nota.
    const [msg] = await t.admin<{ id: string }[]>`
      insert into public.messages (tenant_id, conversation_id, role, content, delivery_status)
      values (${A.tenantId}, ${conv?.id ?? ''}, 'assistant', '¿Sigues interesada?', 'pending')
      returning id`
    await outboxHandlers['message.outbound_requested'](t.deps, A.tenantId, {
      conversationId: conv?.id ?? '',
      messageId: msg?.id ?? '',
    })
    const [row] = await t.admin<{ delivery_status: string }[]>`
      select delivery_status from public.messages where id = ${msg?.id ?? ''}`
    expect(row?.delivery_status).toBe('failed')
    expect(sends().length).toBe(callsBefore)
    const msgs = await messagesOf(lead?.id ?? '')
    expect(msgs.at(-1)).toMatchObject({ role: 'system' })
    expect(msgs.at(-1)?.content).toContain('más de 7 días')
  })

  it('aviso automático al cliente fuera de 24 h (cita confirmada): no se envía, nota + asesor avisado', async () => {
    const lead = await igLead(A.tenantId)
    const [appt] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
      values (${A.tenantId}, ${lead?.id ?? ''}, ${PROP_ID}, now() + interval '20 days', 'confirmed') returning id`
    clock.set(nextContactHour(new Date(Date.now() + 26 * H)))
    const callsBefore = sends().length
    t.outbox.splice(0)
    await noticeAppointmentConfirmed(t.deps, A.tenantId, appt?.id ?? '', 'agent')
    expect(sends().length).toBe(callsBefore)
    const [log] = await t.admin<{ channel: string; status: string; error_message: string }[]>`
      select channel, status, error_message from public.notification_logs
      where tenant_id = ${A.tenantId} and related_id = ${appt?.id ?? ''} order by created_at limit 1`
    expect(log).toMatchObject({ channel: 'instagram', status: 'failed' })
    expect(log?.error_message).toContain('24 h')
    const msgs = await messagesOf(lead?.id ?? '')
    expect(msgs.at(-1)?.content).toContain('Aviso no entregado')
    // El asesor (admin sin WhatsApp conectado) lo recibe por correo.
    expect(t.outbox.some((m) => m.subject.startsWith('Aviso no entregado'))).toBe(true)
  })

  it('el cliente vuelve a escribir días después: se abre una ventana nueva y el bot responde con su memoria', async () => {
    clock.set(new Date(Date.now() + 9 * 24 * H))
    await post(
      `/webhooks/instagram/${A.igChannel}`,
      ig.text('Hola de nuevo, ¿sigue disponible?', 'mid-late-1'),
      IG_SECRET,
    )
    await runInbound()
    clock.set(new Date(Date.now() + 9 * 24 * H + 60_000))
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    expect(ai.runs).toHaveLength(1)
    expect(ai.runs[0]?.conversation.messages.some((m) => m.content.includes('Laureles'))).toBe(true)
    expect(sends().at(-1)?.json).toMatchObject({ messaging_type: 'RESPONSE' })
  })
})
