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
import { SCHEDULES } from '../../../../src/jobs/index'
import { resumeDueAbusePauses } from '../../../../src/modules/messaging/abuse/sweep'
import { serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * () — La pausa del antiabuso se REANUDA SOLA aunque el cliente no vuelva a
 * escribir: al vencer el enfriamiento, el barrido de cada minuto la reanuda (nota interna) y el
 * Empleado IA contesta lo que quedó pendiente. La primera pausa por «otro bot» ya no es
 * permanente (enfriamiento con tope de 10 min); la segunda en 24 h sí espera a una persona.
 */

const CLIENT = '+573004448181'
const MENU = 'Gracias por comunicarte con Servicios XYZ.\n1. Ventas\n2. Soporte\n3. Asesor'
let t: TestApp
let A: { tenantId: string; channelId: string }
let seq = 0
const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `COOL-${seq}-${Date.now()}`,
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

async function receive(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

async function flushReplies() {
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

async function conv() {
  const [row] = await t.admin<
    { bot_paused: boolean; bot_paused_reason: string | null; abuse: Record<string, unknown> }[]
  >`select c.bot_paused, c.bot_paused_reason, c.context->'abuse' as abuse
    from public.conversations c join public.leads l on l.id = c.lead_id
    where c.tenant_id = ${A.tenantId} and l.phone = ${CLIENT}
    order by c.created_at desc limit 1`
  return row
}

const notes = async () =>
  (
    await t.admin<{ content: string }[]>`
      select m.content from public.messages m join public.conversations c on c.id = m.conversation_id
      where c.tenant_id = ${A.tenantId} and m.role = 'system' order by m.created_at, m.id`
  ).map((m) => m.content)

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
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
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
  await t.admin`delete from public.escalations where tenant_id = ${A.tenantId}`
})

describe('enfriamiento del antiabuso con reanudación automática ', () => {
  it('el barrido corre cada minuto', () => {
    expect(SCHEDULES).toContainEqual({ name: JOB_NAMES.abuseCooldown, cron: '* * * * *' })
  })

  it('«otro bot» la primera vez: pausa con enfriamiento, se reanuda sola y contesta lo pendiente', async () => {
    await receive(MENU)
    await flushReplies()
    expect(provider.texts()).toHaveLength(1)
    await receive(MENU)
    await flushReplies()
    expect(await conv()).toMatchObject({ bot_paused: true, bot_paused_reason: 'bot_detected' })
    const [note] = await notes()
    expect(note).toMatch(/se reanuda solo en 10 min \(y contesta lo pendiente\)/i)
    // Se avisa al equipo (escalación) aunque la pausa sea temporal.
    const esc = await t.admin`select 1 from public.escalations where tenant_id = ${A.tenantId}`
    expect(esc).toHaveLength(1)

    // Antes de vencer, el barrido no hace nada.
    clock.advance(5 * 60_000)
    expect(await resumeDueAbusePauses(t.deps)).toBe(0)
    expect((await conv())?.bot_paused).toBe(true)

    // Vencido: se reanuda SIN que nadie escriba y el Empleado IA contesta lo pendiente.
    clock.advance(6 * 60_000)
    const runs = ai.runs.length
    expect(await resumeDueAbusePauses(t.deps)).toBe(1)
    expect((await conv())?.bot_paused).toBe(false)
    expect((await notes()).at(-1)).toMatch(
      /Reanudé al Empleado IA: terminó el enfriamiento de 10 min/,
    )
    await flushReplies()
    expect(ai.runs.length).toBe(runs + 1)
    expect(provider.texts()).toHaveLength(2)
    // Una sola vez.
    expect(await resumeDueAbusePauses(t.deps)).toBe(0)

    // Era un bot de verdad: vuelve a caer y la segunda vez en 24 h espera a una persona.
    await receive(MENU)
    await flushReplies()
    const c = await conv()
    expect(c).toMatchObject({ bot_paused: true, bot_paused_reason: 'bot_detected' })
    expect(c?.abuse).toMatchObject({ active: true, resume_at: null })
    expect((await notes()).at(-1)).toMatch(/No se reanuda solo/)
    clock.advance(3 * 3_600_000)
    expect(await resumeDueAbusePauses(t.deps)).toBe(0)
  })

  it('una ráfaga suelta (15 mensajes) también se reanuda sola al vencer y contesta (un turno)', async () => {
    for (const l of 'abcdefghijklmno') await receive(`pregunta ${l}${l}${l} distinta`)
    await flushReplies()
    expect(await conv()).toMatchObject({ bot_paused: true, bot_paused_reason: 'flood' })
    expect(provider.texts()).toEqual([])
    clock.advance(31 * 60_000)
    expect(await resumeDueAbusePauses(t.deps)).toBe(1)
    await flushReplies()
    // El turno en cola durante la pausa los había marcado como atendidos sin contestar: vuelven a
    // quedar pendientes y salen en UNA respuesta.
    expect(ai.runs).toHaveLength(1)
    expect(provider.texts()).toHaveLength(1)
  })

  it('una pausa de una persona (manual) nunca la toca el barrido', async () => {
    await receive('Hola, busco apartamento')
    await flushReplies()
    await t.admin`update public.conversations set bot_paused = true, bot_paused_reason = 'manual',
      context = jsonb_build_object('abuse', jsonb_build_object('active', true,
        'resume_at', ${new Date(Date.now() - 60_000).toISOString()}::text))
      where tenant_id = ${A.tenantId}`
    clock.advance(60 * 60_000)
    expect(await resumeDueAbusePauses(t.deps)).toBe(0)
    expect(await conv()).toMatchObject({ bot_paused: true, bot_paused_reason: 'manual' })
  })
})
