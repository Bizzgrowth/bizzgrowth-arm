import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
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
import { retryPendingMessages } from '../../../src/jobs/automations'
import { tryKeyLock } from '../../../src/modules/messaging/locks'
import { processReply, replyKey, serializeInbound } from '../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../support/int-app'

const CLIENT = '+573001112233'
const PROP_ID = '0b8a8a4e-0000-4000-8000-000000000001'

let t: TestApp
let A: { tenantId: string; channelId: string }
let B: { tenantId: string; channelId: string }
let seq = 0
let aiReply: ((text: string) => Record<string, unknown> | Error) | null = null

const provider = fakeProvider('evolution')
const ai = fakeAi((req) => {
  const r = aiReply?.(req.inbound.text)
  return r instanceof Error ? r : (r ?? {})
})
const clock = testClock()

function msg(tenant: typeof A, overrides: Partial<InboundMessage> = {}): InboundMessage {
  seq++
  return {
    tenantId: tenant.tenantId,
    channelId: tenant.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `MSG-${seq}-${Date.now()}`,
    type: 'text',
    text: `mensaje ${seq}`,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Prueba',
    timestamp: new Date(),
    ...overrides,
  }
}

async function receive(m: InboundMessage) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

/** Ejecuta las respuestas pendientes con el reloj adelantado (pasa el buffer). */
async function flushReplies() {
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

async function leadOf(tenantId: string, phone = CLIENT) {
  const [row] = await t.admin<
    { id: string }[]
  >`select id from public.leads where tenant_id = ${tenantId} and phone = ${phone}`
  return row?.id ?? null
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
  B = { tenantId: b.tenantId, channelId: await connectDefaultChannel(t, b.tenantId) }
  // Propiedad real y activa del tenant A: el pipeline solo envía media de propiedades `active`.
  await t.admin`insert into public.properties (id, tenant_id, title, property_type, operation_type, price, city, state)
    values (${PROP_ID}, ${A.tenantId}, 'Casa Laureles', 'house', 'sale', 500000000, 'Medellín', 'Antioquia')`
  // Reintentos activos con máximo 2 para probar dead-letter rápido.
  await t.admin`update public.tenant_automations set enabled = true, config = '{"max_retries": 2}'
    where tenant_id = ${A.tenantId} and type = 'retry_queue'`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  provider.state.failTexts = 0
  provider.state.permanentFail = false
  ai.runs.splice(0)
  aiReply = null
  t.queue.clear()
  await t.admin`delete from public.leads where tenant_id in (${A.tenantId}, ${B.tenantId})`
  // un mensaje de grupo se guarda como conversación de GRUPO (sin lead): borrar los leads no
  // la quita y las consultas «de la inmobiliaria» la mezclaban con la del cliente. Las consultas
  // de este archivo además miran solo conversaciones de contacto (`lead_id is not null`).
  await t.admin`delete from public.conversations
    where tenant_id in (${A.tenantId}, ${B.tenantId}) and group_id is not null`
  await t.admin`delete from public.excluded_contacts where tenant_id = ${A.tenantId}`
  await t.admin`delete from public.pending_messages where tenant_id = ${A.tenantId}`
})

describe('pipeline entrante', () => {
  it('texto → lead + mensaje → IA → respuesta enviada y registrada; duplicado ignorado', async () => {
    const m = msg(A, { text: 'Busco apartamento' })
    await receive(m)
    // también se pide la foto de perfil del contacto (en segundo plano, vía QR).
    expect(t.queue.pending.map((j) => j.name)).toEqual([JOB_NAMES.contactAvatar, JOB_NAMES.reply])
    await flushReplies()
    expect(ai.runs).toHaveLength(1)
    expect(ai.runs[0]?.inbound.text).toBe('Busco apartamento')
    // El nombre del perfil de WhatsApp ('Cliente Prueba') nunca llega al asistente.
    expect(ai.runs[0]?.lead?.name ?? null).toBeNull()
    expect(ai.runs[0]?.inbound.sender_name ?? null).toBeNull()
    expect(ai.runs[0]?.tenant.id).toBe(A.tenantId)
    expect(provider.texts()).toEqual(['Respuesta a: Busco apartamento'])
    expect(provider.sent.some((s) => s.kind === 'presence')).toBe(true)
    const rows = await t.admin<{ role: string; delivery_status: string | null }[]>`
      select m.role, m.delivery_status from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where c.tenant_id = ${A.tenantId} and c.lead_id is not null order by m.created_at`
    expect(rows.map((r) => r.role)).toEqual(['user', 'assistant'])
    expect(rows[1]?.delivery_status).toBe('sent')

    // Reintento del proveedor con el mismo id → dedup (nada nuevo en la cola).
    t.queue.clear()
    await receive({ ...m })
    expect(t.queue.pending).toHaveLength(0)
    // El otro tenant no ve nada.
    expect(await leadOf(B.tenantId)).toBeNull()
  })

  it('buffer: varios mensajes seguidos producen UNA respuesta con el texto combinado', async () => {
    await receive(msg(A, { text: 'Hola' }))
    await receive(msg(A, { text: 'quiero arrendar' }))
    await receive(msg(A, { text: 'en Laureles' }))
    expect(t.queue.pending.filter((j) => j.name === JOB_NAMES.reply)).toHaveLength(1)
    await flushReplies()
    expect(ai.runs).toHaveLength(1)
    expect(ai.runs[0]?.inbound.text).toBe('Hola\nquiero arrendar\nen Laureles')
    expect(provider.texts()).toHaveLength(1)
  })

  it('debounce: si el último mensaje es reciente se reprograma sin llamar a la IA', async () => {
    await receive(msg(A, { text: 'uno' }))
    clock.set(new Date())
    await t.queue.runAll((n) => n === JOB_NAMES.reply, 1)
    expect(ai.runs).toHaveLength(0)
    expect(t.queue.pending.filter((j) => j.name === JOB_NAMES.reply)).toHaveLength(1)
    await flushReplies()
    expect(ai.runs).toHaveLength(1)
  })

  it('contacto excluido: solo se registra (sin lead ni respuesta)', async () => {
    await t.admin`insert into public.excluded_contacts (tenant_id, phone, reason) values (${A.tenantId}, ${CLIENT}, 'prueba')`
    await receive(msg(A))
    expect(await leadOf(A.tenantId)).toBeNull()
    expect(t.queue.pending).toHaveLength(0)
    const [log] = await t.admin<{ status: string }[]>`
      select status from public.monitor_process_logs where tenant_id = ${A.tenantId} and step = 'spam_check'
      order by logged_at desc limit 1`
    expect(log?.status).toBe('blocked')
  })

  it('mensajes propios y de grupo se ignoran; #ia off pausa (manual) y #ia on reactiva', async () => {
    await receive(msg(A, { isGroup: true, from: '+573005556677', replyTo: '120363@g.us' }))
    await receive(msg(A, { fromMe: true, isGroup: true, text: 'hola desde el negocio' }))
    expect(await leadOf(A.tenantId)).toBeNull()
    expect(await leadOf(A.tenantId, '+573005556677')).toBeNull()

    await receive(msg(A, { text: 'hola' }))
    await flushReplies()
    provider.clear()
    await receive(msg(A, { fromMe: true, text: '#ia off' }))
    const [conv] = await t.admin<{ bot_paused: boolean; bot_paused_reason: string }[]>`
      select bot_paused, bot_paused_reason from public.conversations where tenant_id = ${A.tenantId} and lead_id is not null`
    expect(conv).toMatchObject({ bot_paused: true, bot_paused_reason: 'manual' })
    // El cliente NO recibe nada (antes veía «🤖 Empleado IA en pausa…»): el #ia se borra para todos.
    expect(provider.texts()).toHaveLength(0)
    expect(provider.sent.some((s) => s.kind === 'delete')).toBe(true)
    await receive(msg(A, { fromMe: true, text: '#ia on' }))
    const [conv2] = await t.admin<
      { bot_paused: boolean }[]
    >`select bot_paused from public.conversations where tenant_id = ${A.tenantId} and lead_id is not null`
    expect(conv2?.bot_paused).toBe(false)
    expect(provider.texts()).toHaveLength(0)

    // `#bot` ya no es comando: no responde ni deja una pausa manual (es un mensaje propio).
    const sent = provider.texts().length
    await receive(msg(A, { fromMe: true, text: '#bot off' }))
    expect(provider.texts()).toHaveLength(sent)
    const [conv3] = await t.admin<{ bot_paused_reason: string | null }[]>`
      select bot_paused_reason from public.conversations where tenant_id = ${A.tenantId} and lead_id is not null`
    expect(conv3?.bot_paused_reason).not.toBe('manual')
  })

  it('Responder desde el celular (QR) pausa al asistente; el eco de lo que él envió no', async () => {
    await receive(msg(A, { text: 'hola' }))
    await flushReplies()
    const pausedOf = async () => {
      const [c] = await t.admin<{ bot_paused: boolean; bot_paused_reason: string | null }[]>`
        select bot_paused, bot_paused_reason from public.conversations where tenant_id = ${A.tenantId} and lead_id is not null`
      return c
    }
    // Eco de lo que envió el asistente (mismo texto, id que aún no se guardó): no pausa.
    await receive(msg(A, { fromMe: true, text: 'Respuesta a: hola' }))
    expect((await pausedOf())?.bot_paused).toBe(false)

    // Una persona responde desde la app de WhatsApp: queda registrada y el asistente se calla.
    await receive(msg(A, { fromMe: true, text: 'Hola, soy Laura, te atiendo yo' }))
    expect(await pausedOf()).toMatchObject({ bot_paused: true, bot_paused_reason: 'agent_reply' })
    const human = await t.admin<{ role: string; human_via_provider: boolean }[]>`
      select m.role, m.human_via_provider from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where c.tenant_id = ${A.tenantId} and c.lead_id is not null and m.content = 'Hola, soy Laura, te atiendo yo'`
    expect(human).toEqual([{ role: 'assistant', human_via_provider: true }])

    // El cliente sigue escribiendo: el asistente no responde.
    provider.clear()
    ai.runs.splice(0)
    await receive(msg(A, { text: 'gracias Laura' }))
    await flushReplies()
    expect(ai.runs).toHaveLength(0)

    // escribirle desde el celular a alguien nuevo crea un CONTACTO (no lead) con su chat
    // y el asistente apagado (más casos en tests/modules/leads/contacts.int.test.ts).
    await receive(msg(A, { fromMe: true, from: '+573004445566', text: 'hola primo' }))
    const [contact] = await t.admin<{ lead_since: Date | null; name: string | null }[]>`
      select lead_since, name from public.leads where tenant_id = ${A.tenantId} and phone = '+573004445566'`
    expect(contact).toEqual({ lead_since: null, name: null })
  })

  it('bot en pausa: registra el mensaje, avisa al asesor y no responde', async () => {
    await receive(msg(A, { text: 'primero' }))
    await flushReplies()
    await t.admin`update public.conversations set bot_paused = true, bot_paused_reason = 'escalation' where tenant_id = ${A.tenantId}`
    await t.admin`update public.users set phone = '+573009990000' where tenant_id = ${A.tenantId}`
    // El aviso al asesor se limita a uno cada 10 min: el mensaje anterior es "viejo".
    await t.admin`update public.messages set created_at = now() - interval '20 minutes' where tenant_id = ${A.tenantId}`
    provider.clear()
    ai.runs.splice(0)
    t.queue.clear()
    await receive(msg(A, { text: '¿hay alguien?' }))
    // Sin respuesta en cola (la foto del contacto ya se pidió con el primer mensaje: deduplicada).
    expect(t.queue.pending).toHaveLength(0)
    expect(ai.runs).toHaveLength(0)
    const notice = provider.sent.find((s) => s.to === '+573009990000')
    expect(notice?.text).toContain('¿hay alguien?')
    expect(notice?.text).toContain('el Empleado IA está en pausa')
    const [count] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.messages m join public.conversations c on c.id = m.conversation_id
      where c.tenant_id = ${A.tenantId} and c.lead_id is not null and m.role = 'user'`
    expect(count?.n).toBe(2)
  })

  it('lock por tenant:teléfono: con otra respuesta en curso se reprograma', async () => {
    await receive(msg(A, { text: 'hola' }))
    const job = t.queue.pending.find((j) => j.name === JOB_NAMES.reply)
    expect(job).toBeDefined()
    t.queue.clear()
    const unlock = await tryKeyLock(t.deps, `wa-reply:${replyKey(A.tenantId, CLIENT)}`)
    expect(unlock).not.toBeNull()
    clock.set(new Date(Date.now() + 60_000))
    await processReply(t.deps, job?.data as never)
    expect(ai.runs).toHaveLength(0)
    expect(t.queue.pending.map((j) => j.name)).toEqual([JOB_NAMES.reply])
    await unlock?.()
    await flushReplies()
    expect(ai.runs).toHaveLength(1)
  })

  it('Álbum de las fotos ELEGIDAS con un solo pie y sin repetir lo ya enviado', async () => {
    await t.admin`update public.properties
      set images = array['https://cdn.test/1.jpg', 'https://cdn.test/2.jpg', 'https://cdn.test/3.jpg'],
          assistant_media = array['https://cdn.test/2.jpg', 'https://cdn.test/1.jpg']
      where id = ${PROP_ID}`
    aiReply = () => ({
      reply_text: '🏠 *Casa Laureles* — $500.000.000',
      // La IA pide una foto NO elegida (3.jpg): la API manda la selección, no lo que pide la IA.
      media: [{ property_id: PROP_ID, urls: ['https://cdn.test/3.jpg'], type: 'image' }],
      context_update: {
        shown_property_ids: [PROP_ID],
        shown_properties: [{ id: PROP_ID, title: 'Casa Laureles' }],
        media_sent: [],
      },
    })
    await receive(msg(A, { text: 'muéstrame la casa laureles' }))
    await flushReplies()
    const media = provider.sent.filter((s) => s.kind === 'media')
    expect(media.map((m) => m.media?.url)).toEqual([
      'https://cdn.test/2.jpg',
      'https://cdn.test/1.jpg',
    ])
    // Un solo pie, en la primera (álbum), no un texto repetido por foto.
    expect(media.map((m) => m.media?.caption ?? null)).toEqual(['📷 Casa Laureles', null])
    expect(provider.texts()).toEqual(['🏠 *Casa Laureles* — $500.000.000'])

    provider.clear()
    await receive(msg(A, { text: 'otra vez' }))
    await flushReplies()
    const sent = ai.runs[1]?.context.media_sent ?? []
    expect(sent.filter((k) => k.startsWith(`${PROP_ID}:i:`))).toHaveLength(2)
    expect(ai.runs[1]?.context.shown_property_ids).toEqual([PROP_ID])
    expect(provider.sent.filter((s) => s.kind === 'media')).toHaveLength(0)
    await t.admin`update public.properties set images = '{}', assistant_media = '{}' where id = ${PROP_ID}`
  })

  it('IA caída → al cliente NO le llega nada  + escalación para un humano', async () => {
    aiReply = () => new Error('AI_NOT_CONFIGURED')
    await receive(msg(A, { text: 'hola' }))
    await flushReplies()
    // «escribiendo…» y la suscripción a la presencia no son mensajes al cliente.
    expect(provider.sent.filter((s) => s.kind !== 'presence' && s.kind !== 'watch')).toEqual([])
    const esc = await t.admin<{ reason: string; status: string; reason_detail: string }[]>`
      select reason, status, reason_detail from public.escalations where tenant_id = ${A.tenantId}`
    expect(esc).toEqual([
      {
        reason: 'other',
        status: 'open',
        reason_detail:
          'La IA no pudo responder: La IA no está configurada en el servidor: no hay ningún proveedor con clave.',
      },
    ])
    const [conv] = await t.admin<
      { bot_paused: boolean; status: string }[]
    >`select bot_paused, status from public.conversations where tenant_id = ${A.tenantId} and lead_id is not null`
    expect(conv).toMatchObject({ bot_paused: true, status: 'escalated' })
  })

  it('envío fallido → 3 reintentos → pending_messages → reintento resuelve; persistente → dead', async () => {
    // El reintento es global (todas las inmobiliarias): sin restos de corridas anteriores en la
    // base de pruebas, las cuentas de abajo son solo de este caso.
    await t.admin`delete from public.pending_messages`
    provider.state.failTexts = 4
    await receive(msg(A, { text: 'hola' }))
    await flushReplies()
    expect(provider.texts()).toHaveLength(0)
    const [pending] = await t.admin<{ id: string; status: string; next_retry_at: Date }[]>`
      select id, status, next_retry_at from public.pending_messages where tenant_id = ${A.tenantId}`
    expect(pending?.status).toBe('pending')
    let [m] = await t.admin<{ delivery_status: string }[]>`
      select m.delivery_status from public.messages m join public.conversations c on c.id = m.conversation_id
      where c.tenant_id = ${A.tenantId} and c.lead_id is not null and m.role = 'assistant'`
    expect(m?.delivery_status).toBe('pending')

    // No vence aún.
    clock.set(new Date(Date.now()))
    expect((await retryPendingMessages(t.deps)).processed).toBe(0)
    clock.set(new Date(Date.now() + 2 * 60_000))
    const r = await retryPendingMessages(t.deps)
    expect(r).toMatchObject({ processed: 1, resolved: 1 })
    expect(provider.texts()).toEqual(['Respuesta a: hola'])
    ;[m] = await t.admin<{ delivery_status: string }[]>`
      select m.delivery_status from public.messages m join public.conversations c on c.id = m.conversation_id
      where c.tenant_id = ${A.tenantId} and c.lead_id is not null and m.role = 'assistant'`
    expect(m?.delivery_status).toBe('sent')

    // Falla persistente: max_retries = 2 → pending → dead.
    provider.state.permanentFail = true
    await receive(msg(A, { text: 'segundo' }))
    await flushReplies()
    clock.set(new Date(Date.now() + 2 * 60_000))
    expect((await retryPendingMessages(t.deps)).dead).toBe(0)
    clock.set(new Date(Date.now() + 10 * 60_000))
    expect((await retryPendingMessages(t.deps)).dead).toBe(1)
    const rows = await t.admin<{ status: string; retry_count: number }[]>`
      select status, retry_count from public.pending_messages where tenant_id = ${A.tenantId} order by created_at`
    expect(rows.map((x) => x.status)).toEqual(['resolved', 'dead'])
  })
})

describe('respuestas del propietario (botones)', () => {
  const OWNER = '+573004447700'
  let ownerId: string
  let leadId: string

  async function setupAppointment(): Promise<{ appointmentId: string; propertyId: string }> {
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, owner_id, images)
      values (${A.tenantId}, 'Apto Poblado', 'apartment', 'rent', 2500000, 'Medellín', 'Antioquia', ${ownerId}, '{}')
      returning id`
    const [a] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
      values (${A.tenantId}, ${leadId}, ${p?.id ?? ''}, now() + interval '2 days', 'pending_approval') returning id`
    return { appointmentId: a?.id ?? '', propertyId: p?.id ?? '' }
  }

  beforeEach(async () => {
    await t.admin`delete from public.owners where tenant_id = ${A.tenantId}`
    const [o] = await t.admin<{ id: string }[]>`
      insert into public.owners (tenant_id, name, phone, requires_visit_approval)
      values (${A.tenantId}, 'Pedro Dueño', ${OWNER}, true) returning id`
    ownerId = o?.id ?? ''
    const [l] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${A.tenantId}, ${CLIENT}, 'Laura') returning id`
    leadId = l?.id ?? ''
  })

  const status = async (id: string) =>
    (
      await t.admin<{ status: string }[]>`select status from public.appointments where id = ${id}`
    )[0]?.status

  it('Confirmar visita → confirmed + aviso al cliente (idempotente)', async () => {
    const { appointmentId } = await setupAppointment()
    await receive(
      msg(A, {
        from: OWNER,
        replyTo: OWNER.slice(1),
        type: 'button',
        text: 'Confirmar visita',
        buttonPayload: `confirm:${appointmentId}`,
      }),
    )
    expect(await status(appointmentId)).toBe('confirmed')
    expect(provider.sent.find((s) => s.to === CLIENT)?.text).toContain('confirmó tu visita')
    expect(provider.sent.find((s) => s.to === OWNER.slice(1))?.text).toContain('Visita confirmada')
    expect(t.queue.pending).toHaveLength(0)
    // Repetido: no re-notifica.
    provider.clear()
    await receive(
      msg(A, {
        from: OWNER,
        replyTo: OWNER.slice(1),
        type: 'button',
        text: 'Confirmar visita',
        buttonPayload: `confirm:${appointmentId}`,
      }),
    )
    expect(provider.sent.filter((s) => s.to === CLIENT)).toHaveLength(0)
    const [ev] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.outbox_events where tenant_id = ${A.tenantId} and type = 'appointment.confirmed'`
    expect(ev?.n).toBe(1)
  })

  it('Reprogramar → cancelled + escalación alta + aviso al cliente', async () => {
    const { appointmentId } = await setupAppointment()
    await receive(
      msg(A, {
        from: OWNER,
        replyTo: OWNER.slice(1),
        type: 'button',
        text: 'Reprogramar',
        buttonPayload: `reschedule:${appointmentId}`,
      }),
    )
    expect(await status(appointmentId)).toBe('cancelled')
    const esc = await t.admin<
      { reason: string; priority: string }[]
    >`select reason, priority from public.escalations where lead_id = ${leadId}`
    expect(esc).toEqual([{ reason: 'user_request', priority: 'high' }])
    expect(provider.sent.find((s) => s.to === CLIENT)?.text).toContain('reprogramar')
  })

  it('Ya no disponible (texto, sin payload) → propiedad inactive + cita cancelada + escalación', async () => {
    const { appointmentId, propertyId } = await setupAppointment()
    await receive(msg(A, { from: OWNER, replyTo: OWNER.slice(1), text: 'Ya no disponible' }))
    expect(await status(appointmentId)).toBe('cancelled')
    const [p] = await t.admin<
      { status: string }[]
    >`select status from public.properties where id = ${propertyId}`
    expect(p?.status).toBe('inactive')
    const esc = await t.admin<
      { reason: string }[]
    >`select reason from public.escalations where lead_id = ${leadId}`
    expect(esc.map((e) => e.reason)).toEqual(['complex_question'])
    const types = await t.admin<{ type: string }[]>`
      select type from public.outbox_events where tenant_id = ${A.tenantId} and processed_at is null order by created_at`
    expect(types.map((x) => x.type)).toEqual(
      expect.arrayContaining([
        'appointment.cancelled',
        'property.deactivated',
        'escalation.created',
      ]),
    )
  })

  it('un payload de cita de OTRO tenant no se aplica', async () => {
    const { appointmentId } = await setupAppointment()
    // El mismo teléfono escribe al canal del tenant B (no es propietario allí) → flujo normal.
    await receive(
      msg(B, {
        from: OWNER,
        replyTo: OWNER.slice(1),
        type: 'button',
        text: 'Confirmar visita',
        buttonPayload: `confirm:${appointmentId}`,
      }),
    )
    expect(await status(appointmentId)).toBe('pending_approval')
  })
})
