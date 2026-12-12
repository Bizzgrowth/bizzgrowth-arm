import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunRequest, AgentRunResult } from '../../../src/integrations/ai/client'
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
import { sendReminders } from '../../../src/jobs/automations'
import { outboxHandlers } from '../../../src/jobs/outbox'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { reminderMorning } from '../../support/agenda-time'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * El asistente nunca ofrece, reenvía media ni confirma/recuerda visitas de una propiedad
 * que no está `active`. Pipeline (contexto a la IA + envío de álbumes), respuesta del
 * propietario, recordatorios y respuestas manuales del asesor. Dos tenants, cada estado.
 */

const CLIENT = '+573001118899'
const ADVISOR = '+573009998877'
const OWNER = '+573004448877'
const NOT_ACTIVE = ['inactive', 'sold', 'rented'] as const

let t: TestApp
let A: { tenantId: string; channelId: string }
let B: { tenantId: string; channelId: string }
let seq = 0
let aiReply: ((req: AgentRunRequest) => Partial<AgentRunResult>) | null = null
let propActive: string
let propOther: string
let propB: string

const provider = fakeProvider('evolution')
const ai = fakeAi((req) => aiReply?.(req) ?? {})
const clock = testClock()

function msg(tenant: typeof A, overrides: Partial<InboundMessage> = {}): InboundMessage {
  seq++
  return {
    tenantId: tenant.tenantId,
    channelId: tenant.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `DISP-${seq}-${Date.now()}`,
    type: 'text',
    text: `mensaje ${seq}`,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Disponibilidad',
    timestamp: new Date(),
    ...overrides,
  }
}

async function receive(m: InboundMessage) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

async function flushReplies() {
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

/** Un turno completo del cliente. */
async function turn(text: string, tenant = A) {
  await receive(msg(tenant, { text }))
  await flushReplies()
}

const setStatus = (id: string, status: string) =>
  t.admin`update public.properties set status = ${status} where id = ${id}`

async function insertProperty(tenant: string, title: string, ownerId: string | null = null) {
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, owner_id, images)
    values (${tenant}, ${title}, 'apartment', 'rent', 2800000, 'Bogotá', 'Cundinamarca', ${ownerId},
            ${[`https://cdn.test/${title.replace(/\W+/g, '-')}.jpg`]}) returning id`
  return p?.id ?? ''
}

const media = (propertyId: string, tag: string) => ({
  property_id: propertyId,
  urls: [`https://cdn.test/${tag}-1.jpg`, `https://cdn.test/${tag}-2.jpg`],
  type: 'image' as const,
})

/** sin fotos elegidas, el asistente manda solo la portada (la única foto de cada una). */
const cover = (title: string) => `https://cdn.test/${title.replace(/\W+/g, '-')}.jpg`

const sentMedia = () => provider.sent.filter((s) => s.kind === 'media').map((s) => s.media?.url)

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
  B = { tenantId: b.tenantId, channelId: await connectDefaultChannel(t, b.tenantId) }
  await t.admin`update public.users set phone = ${ADVISOR} where tenant_id = ${A.tenantId}`
  propActive = await insertProperty(A.tenantId, 'Apto Chapinero')
  propOther = await insertProperty(A.tenantId, 'Casa Usaquén')
  propB = await insertProperty(B.tenantId, 'Apto de otro tenant')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  ai.runs.splice(0)
  aiReply = null
  t.queue.clear()
  for (const id of [propActive, propOther, propB]) await setStatus(id, 'active')
  await t.admin`delete from public.leads where tenant_id in (${A.tenantId}, ${B.tenantId})`
  await t.admin`delete from public.owners where tenant_id = ${A.tenantId}`
  await t.admin`delete from public.monitor_process_logs where tenant_id = ${A.tenantId}`
})

describe('pipeline: contexto que recibe la IA', () => {
  it.each(NOT_ACTIVE)(
    'propiedad ya mostrada y luego %s → available:false en el siguiente turno',
    async (s) => {
      aiReply = () => ({
        reply_text: '🏠 Apto Chapinero\n🏠 Casa Usaquén',
        context_update: {
          shown_property_ids: [propActive, propOther],
          shown_properties: [
            { id: propActive, title: 'Apto Chapinero' },
            { id: propOther, title: 'Casa Usaquén' },
          ],
        },
      })
      await turn('busco apartamento en Bogotá')
      aiReply = null
      // El staff la marca no disponible: aplica en el turno siguiente (sin caché).
      await setStatus(propOther, s)
      await turn('¿y la segunda sigue disponible?')
      const ctx = ai.runs[1]?.context
      expect(ctx?.shown_properties).toEqual([
        { id: propActive, title: 'Apto Chapinero', available: true },
        { id: propOther, title: 'Casa Usaquén', available: false },
      ])
      expect(ctx?.unavailable_property_ids).toEqual([propOther])
      // Compatibilidad: la lista de ids no cambia.
      expect(ctx?.shown_property_ids).toEqual([propActive, propOther])

      // Reactivada → vuelve a estar disponible en el turno siguiente.
      await setStatus(propOther, 'active')
      await turn('¿y ahora?')
      expect(ai.runs[2]?.context.unavailable_property_ids).toEqual([])
    },
  )

  it('una propiedad de OTRO tenant en el contexto nunca cuenta como disponible', async () => {
    aiReply = () => ({
      reply_text: 'ok',
      context_update: {
        shown_property_ids: [propB],
        shown_properties: [{ id: propB, title: 'Apto de otro tenant' }],
      },
    })
    await turn('hola')
    aiReply = null
    await turn('¿y esa?')
    expect(ai.runs[1]?.context.unavailable_property_ids).toEqual([propB])
    expect(ai.runs[1]?.context.shown_properties?.[0]?.available).toBe(false)
  })

  it('citas del contexto con property_available según el estado actual', async () => {
    await turn('hola')
    const [lead] = await t.admin<{ id: string }[]>`
      select id from public.leads where tenant_id = ${A.tenantId} and phone = ${CLIENT}`
    await t.admin`insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
      values (${A.tenantId}, ${lead?.id ?? ''}, ${propActive}, now() + interval '2 days', 'scheduled'),
             (${A.tenantId}, ${lead?.id ?? ''}, ${propOther}, now() + interval '3 days', 'scheduled')`
    await setStatus(propOther, 'sold')
    await turn('¿cuándo es mi visita?')
    const appts = ai.runs[1]?.appointments ?? []
    expect(appts.map((a) => [a.property_id, a.property_available])).toEqual([
      [propActive, true],
      [propOther, false],
    ])
  })
})

describe('pipeline: envío de álbumes', () => {
  it.each(NOT_ACTIVE)(
    'media de una propiedad %s se descarta antes de enviar (y se registra)',
    async (s) => {
      await setStatus(propOther, s)
      aiReply = () => ({
        reply_text: 'Te muestro:\n🏠 Apto Chapinero\n🏠 Casa Usaquén',
        media: [media(propActive, 'activa'), media(propOther, 'no-disp'), media(propB, 'ajena')],
        context_update: {
          shown_property_ids: [propActive, propOther],
          shown_properties: [
            { id: propActive, title: 'Apto Chapinero' },
            { id: propOther, title: 'Casa Usaquén' },
          ],
          media_sent: [propActive, propOther, propB],
        },
      })
      await turn('muéstrame fotos')
      // Solo sale la de la propiedad disponible (y, lo que la API elige: su portada).
      expect(sentMedia()).toEqual([cover('Apto Chapinero')])
      const [log] = await t.admin<{ status: string; details: { property_ids: string[] } }[]>`
      select status, details from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'send_media'`
      expect(log?.status).toBe('blocked')
      expect(log?.details.property_ids.sort()).toEqual([propOther, propB].sort())
      // Lo descartado no queda como "ya enviado": si se reactiva, sus fotos sí se envían.
      const [cc] = await t.admin<{ media_sent: Record<string, string> }[]>`
      select cc.media_sent from public.conversation_context cc
      join public.conversations c on c.id = cc.conversation_id where c.tenant_id = ${A.tenantId}`
      const keys = Object.keys(cc?.media_sent ?? {})
      expect(keys.some((k) => k.startsWith(`${propActive}:i:`))).toBe(true)
      expect(keys.filter((k) => k.startsWith(propOther) || k.startsWith(propB))).toEqual([])

      await setStatus(propOther, 'active')
      provider.clear()
      aiReply = () => ({ reply_text: '🏠 Casa Usaquén', media: [media(propOther, 'reactivada')] })
      await turn('¿y la casa?')
      expect(sentMedia()).toEqual([cover('Casa Usaquén')])
    },
  )
})

describe('respuesta del propietario', () => {
  async function pendingVisit() {
    const [o] = await t.admin<{ id: string }[]>`
      insert into public.owners (tenant_id, name, phone, requires_visit_approval)
      values (${A.tenantId}, 'Marta Dueña', ${OWNER}, true) returning id`
    const prop = await insertProperty(A.tenantId, `Apto Dueña ${seq++}`, o?.id ?? null)
    const [l] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${A.tenantId}, ${CLIENT}, 'Laura') returning id`
    const [a] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
      values (${A.tenantId}, ${l?.id ?? ''}, ${prop}, now() + interval '2 days', 'pending_approval') returning id`
    return { prop, appt: a?.id ?? '', lead: l?.id ?? '' }
  }
  const apptStatus = async (id: string) =>
    (
      await t.admin<{ status: string }[]>`select status from public.appointments where id = ${id}`
    )[0]?.status

  it.each(NOT_ACTIVE)(
    'Confirmar sobre una propiedad %s NO confirma ni avisa al cliente; escala',
    async (s) => {
      const v = await pendingVisit()
      await setStatus(v.prop, s)
      await receive(
        msg(A, {
          from: OWNER,
          replyTo: OWNER.slice(1),
          type: 'button',
          text: 'Confirmar visita',
          buttonPayload: `confirm:${v.appt}`,
        }),
      )
      expect(await apptStatus(v.appt)).toBe('pending_approval')
      expect(provider.sent.filter((m) => m.to === CLIENT)).toHaveLength(0)
      expect(provider.sent.find((m) => m.to === OWNER.slice(1))?.text).toContain(
        'ya no está activa',
      )
      const esc = await t.admin<{ reason: string; priority: string; property_id: string }[]>`
      select reason, priority, property_id from public.escalations where lead_id = ${v.lead}`
      expect(esc).toEqual([{ reason: 'complex_question', priority: 'high', property_id: v.prop }])
    },
  )

  it('"Ya no disponible" sigue cancelando aunque el staff ya la hubiera marcado inactiva', async () => {
    const v = await pendingVisit()
    await setStatus(v.prop, 'inactive')
    await receive(msg(A, { from: OWNER, replyTo: OWNER.slice(1), text: 'Ya no disponible' }))
    expect(await apptStatus(v.appt)).toBe('cancelled')
    expect(provider.sent.find((m) => m.to === CLIENT)?.text).toContain('ya no está disponible')
  })
})

describe('recordatorios de citas', () => {
  beforeEach(async () => {
    await t.admin`update public.tenant_automations set enabled = true,
      config = ${t.admin.json({ remind_24h: true, remind_1h: true } as never)}
      where tenant_id in (${A.tenantId}, ${B.tenantId}) and type = 'reminders'`
    await t.admin`update public.tenant_automations set enabled = false
      where tenant_id in (${A.tenantId}, ${B.tenantId}) and type <> 'reminders'`
    await t.admin`delete from public.appointments where tenant_id in (${A.tenantId}, ${B.tenantId})`
    // el reloj de los recordatorios es una mañana hábil fija; las citas que otros archivos
    // dejaron en la base compartida no deben contar aquí.
    await t.admin`update public.tenant_automations set enabled = false
      where type = 'reminders' and tenant_id not in (${A.tenantId}, ${B.tenantId})`
    // Los recordatorios ya no se apagan por `tenant_automations` (nodo del asistente): las citas
    // de la semilla demo que caen en la ventana de 73 h según la fecha contaban aquí (fallaba
    // según el día, también en la rama principal). Se dan por recordadas.
    await t.admin`update public.appointments set reminder_24h_sent = true, reminder_1h_sent = true
      where tenant_id not in (${A.tenantId}, ${B.tenantId})`
  })

  async function visitSoon(tenant: string, propertyId: string, phone = CLIENT) {
    const [l] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${tenant}, ${phone}, 'Pablo')
      on conflict (tenant_id, phone) where channel = 'whatsapp' do update set name = excluded.name returning id`
    // hora fija en franja (Ley 2300) y agendada con antelación. por defecto solo sale
    // el final (1 h antes): la visita es dentro de 1 h, así su recordatorio toca ahora.
    const now = clock.now().getTime()
    const [a] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status, created_at)
      values (${tenant}, ${l?.id ?? ''}, ${propertyId}, ${new Date(now + 3_600_000).toISOString()},
              'scheduled', ${new Date(now - 2 * 86_400_000).toISOString()}) returning id`
    return { lead: l?.id ?? '', appt: a?.id ?? '' }
  }

  it.each(NOT_ACTIVE)(
    'propiedad %s: sin recordatorio al cliente; aviso al asesor + escalación',
    async (s) => {
      clock.set(reminderMorning())
      const v = await visitSoon(A.tenantId, propOther)
      await setStatus(propOther, s)
      expect(await sendReminders(t.deps)).toBe(1)
      expect(provider.sent.filter((m) => m.to === CLIENT || m.to === CLIENT.slice(1))).toHaveLength(
        0,
      )
      const toAdvisor = provider.sent.filter((m) => m.to.includes(ADVISOR.slice(1)))
      expect(toAdvisor).toHaveLength(1)
      expect(toAdvisor[0]?.text).toContain('ya no está activa')
      const esc = await t.admin<{ reason: string; priority: string }[]>`
      select reason, priority from public.escalations where lead_id = ${v.lead}`
      expect(esc).toEqual([{ reason: 'complex_question', priority: 'high' }])
      // La cita no se cancela sola y no se repite el aviso en la misma ventana.
      const [a] = await t.admin<
        { status: string }[]
      >`select status from public.appointments where id = ${v.appt}`
      expect(a?.status).toBe('scheduled')
      provider.clear()
      expect(await sendReminders(t.deps)).toBe(0)
      expect(provider.sent).toHaveLength(0)
    },
  )

  it('propiedad activa: recordatorio normal al cliente (sin regresión), también en el otro tenant', async () => {
    clock.set(reminderMorning())
    await visitSoon(A.tenantId, propActive)
    await visitSoon(B.tenantId, propB)
    await sendReminders(t.deps)
    const toClient = provider.sent.filter((m) => m.to === CLIENT || m.to === CLIENT.slice(1))
    expect(toClient.length).toBeGreaterThanOrEqual(2)
    const [esc] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.escalations where tenant_id in (${A.tenantId}, ${B.tenantId})`
    expect(esc?.n).toBe(0)
  })
})

describe('respuesta manual del asesor', () => {
  async function manualMessage(content: string) {
    await turn('hola')
    const [c] = await t.admin<{ id: string }[]>`
      select id from public.conversations where tenant_id = ${A.tenantId}`
    const [m] = await t.admin<{ id: string }[]>`
      insert into public.messages (tenant_id, conversation_id, role, content, delivery_status)
      values (${A.tenantId}, ${c?.id ?? ''}, 'assistant', ${content}, 'pending') returning id`
    provider.clear()
    await outboxHandlers['message.outbound_requested'](t.deps, A.tenantId, {
      conversationId: c?.id ?? '',
      messageId: m?.id ?? '',
    })
    return m?.id ?? ''
  }

  const warnings = () =>
    t.admin<{ details: { warning?: string; properties?: { id: string }[] } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'send_whatsapp' and details ? 'warning'`

  it.each(NOT_ACTIVE)(
    'enlace a una propiedad %s: se envía igual y queda advertencia',
    async (s) => {
      await setStatus(propOther, s)
      const text = `Mira esta: https://app.test/p/demo/propiedades/${propOther} y esta foto https://cdn.test/Casa-Usaqu-n.jpg`
      await manualMessage(text)
      expect(provider.texts()).toEqual([text])
      const w = await warnings()
      expect(w).toHaveLength(1)
      expect(w[0]?.details.warning).toBe('manual_reply_links_unavailable_property')
      expect(w[0]?.details.properties?.map((p) => p.id)).toEqual([propOther])
    },
  )

  it('enlace a una propiedad activa: sin advertencia', async () => {
    await manualMessage(`Mira esta: https://app.test/p/demo/propiedades/${propActive}`)
    expect(provider.texts()).toHaveLength(1)
    expect(await warnings()).toHaveLength(0)
  })
})
