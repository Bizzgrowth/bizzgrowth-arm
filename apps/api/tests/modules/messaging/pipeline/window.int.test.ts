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
import { applyPresence } from '../../../../src/modules/inbox-messages/presence'
import { replyKey, serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * Ventana antes de responder en el pipeline real (cola en memoria y reloj de prueba):
 * mínimo de silencio, máximo si el cliente escribe, tope antispam y adjuntos en proceso.
 */

const CLIENT = '+573004445566'
const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: { tenantId: string; channelId: string }
let seq = 0

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `WIN-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: null,
    timestamp: new Date(),
  }
}

async function receive(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

/** `created_at` del último mensaje del cliente (la ventana cuenta con la hora de la base). */
async function lastAt(): Promise<Date> {
  const [row] = await t.admin<{ at: Date }[]>`
    select m.created_at as at from public.messages m
    where m.tenant_id = ${A.tenantId} and m.role = 'user' order by m.created_at desc limit 1`
  return row?.at ?? new Date()
}

/** Corre UNA vez los turnos pendientes con el reloj a `seconds` del último mensaje. */
async function runAt(seconds: number, from?: Date) {
  clock.set(new Date((from ?? (await lastAt())).getTime() + seconds * 1000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply, 1)
}

const replyJobs = () => t.queue.pending.filter((j) => j.name === JOB_NAMES.reply)

/** Mueve hacia atrás los mensajes del cliente (para simular una ráfaga larga). */
const shiftMessages = (seconds: number) =>
  t.admin`update public.messages set created_at = created_at - make_interval(secs => ${seconds})
    where tenant_id = ${A.tenantId}`

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app, 'Ventana antes de responder')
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
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
  await t.admin`delete from public.inbound_dedup where tenant_id = ${A.tenantId}`
})

describe('ventana antes de responder (8 s / 20 s / 45 s por defecto)', () => {
  it('tres mensajes seguidos dan UNA respuesta; el silencio de 8 s responde a los 8 s', async () => {
    await receive('Hola')
    await receive('busco apartamento')
    await receive('en Envigado')
    expect(replyJobs()).toHaveLength(1)
    expect(replyJobs()[0]?.opts.startAfterSeconds).toBe(8)
    await runAt(3)
    expect(ai.runs).toHaveLength(0)
    expect(replyJobs()[0]?.opts.startAfterSeconds).toBe(5)
    await runAt(8)
    expect(ai.runs.map((r) => r.inbound.text)).toEqual(['Hola\nbusco apartamento\nen Envigado'])
  })

  it('Tres mensajes con 4 y 7 s entre sí (ritmo real de los chats) → UNA respuesta', async () => {
    await receive('Hola! estoy interesad@ en Mirador del Parque')
    await shiftMessages(4)
    await receive('Precio de 3 habitaciones')
    // A los 7 s del segundo el silencio de 8 s aún no se cumple: no ha respondido nada.
    await runAt(7)
    expect(ai.runs).toHaveLength(0)
    await shiftMessages(7)
    await receive('y necesito 2 parqueaderos')
    await runAt(8)
    expect(ai.runs.map((r) => r.inbound.text)).toEqual([
      'Hola! estoy interesad@ en Mirador del Parque\nPrecio de 3 habitaciones\ny necesito 2 parqueaderos',
    ])
    expect(provider.texts().filter((x) => x.startsWith('Respuesta a:'))).toHaveLength(1)
  })

  it('si el cliente sigue escribiendo, alarga hasta 20 s; al dejar de escribir responde ya', async () => {
    await receive('Quiero ver la casa')
    await applyPresence(t.deps, A.tenantId, [{ jid: CLIENT, state: 'composing' }])
    await runAt(8)
    expect(ai.runs).toHaveLength(0)
    await runAt(19)
    expect(ai.runs).toHaveLength(0)
    await runAt(20)
    expect(ai.runs).toHaveLength(1)

    // Dejó de escribir antes del máximo: responde en cuanto se cumple el silencio.
    ai.runs.splice(0)
    await receive('y el precio?')
    await applyPresence(t.deps, A.tenantId, [{ jid: CLIENT, state: 'composing' }])
    await applyPresence(t.deps, A.tenantId, [{ jid: CLIENT, state: 'paused' }])
    await runAt(8)
    expect(ai.runs.map((r) => r.inbound.text)).toEqual(['y el precio?'])
  })

  it('spam continuo: al tope de 45 s desde el primero corre UN turno con todo lo acumulado', async () => {
    await receive('uno')
    await receive('dos')
    await shiftMessages(12)
    await receive('tres')
    // El primero tiene 12 s: sigue la ventana (el último acaba de llegar).
    await runAt(1)
    expect(ai.runs).toHaveLength(0)
    await shiftMessages(34)
    await receive('cuatro')
    // El primero ya pasa de 45 s: aunque el último sea de ahora, se responde con todo.
    await runAt(0.5)
    expect(ai.runs.map((r) => r.inbound.text)).toEqual(['uno\ndos\ntres\ncuatro'])
  })

  it('un adjunto en proceso hace esperar (con el mismo tope) y al quedar listo aplica el silencio', async () => {
    await receive('te mando la foto de la fachada')
    // Llega otra cosa del mismo cliente que aún se procesa (descarga + descripción).
    await t.admin`insert into public.inbound_dedup (provider, message_id, tenant_id, sender_key)
      values ('evolution', ${`${A.channelId}:FOTO-${Date.now()}`}, ${A.tenantId},
        ${replyKey(A.tenantId, CLIENT)})`
    await runAt(6)
    expect(ai.runs).toHaveLength(0)
    expect(replyJobs()[0]?.opts.startAfterSeconds).toBe(1)
    await runAt(44)
    expect(ai.runs).toHaveLength(0)
    // Tope: a los 45 s responde aunque siga en proceso.
    await runAt(45)
    expect(ai.runs).toHaveLength(1)

    // Listo antes del tope: la ventana de texto (8 s) manda.
    ai.runs.splice(0)
    await receive('¿la vieron?')
    await runAt(8.5)
    expect(ai.runs).toHaveLength(0)
    await t.admin`update public.inbound_dedup set done_at = now() where tenant_id = ${A.tenantId}`
    await runAt(8.5)
    expect(ai.runs).toHaveLength(1)
  })

  it('el trabajo de entrada marca su fin (también si se descarta)', async () => {
    await receive('hola')
    const rows = await t.admin<{ sender_key: string | null; done: boolean }[]>`
      select sender_key, done_at is not null as done from public.inbound_dedup
      where tenant_id = ${A.tenantId}`
    expect(rows).toEqual([{ sender_key: replyKey(A.tenantId, CLIENT), done: true }])
  })
})
