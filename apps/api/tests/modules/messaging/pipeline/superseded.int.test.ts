import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunResult } from '../../../../src/integrations/ai/client'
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
import { SUPERSEDED_REASON } from '../../../../src/modules/messaging/pipeline/superseded'
import { cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * Mensajes seguidos del cliente = UNA respuesta, también cuando el último llega mientras
 * la IA piensa (chats reales: «Hl» + «Bella» a 6 s, o el copy del anuncio + «Precio de 3
 * habitaciones» a 9 s, recibían dos respuestas cruzadas). Pipeline real con cola en memoria y
 * reloj de prueba; la IA simulada deja «escribir» al cliente durante su turno.
 */

const CLIENT = '+573007778899'
const provider = fakeProvider('evolution')
/** Lo que hace el cliente MIENTRAS la IA piensa (una vez) y lo que devuelve ese turno. */
let duringRun: { text: string; result?: Partial<AgentRunResult> } | null = null
const ai = fakeAi(async () => {
  const step = duringRun
  if (!step) return {}
  duringRun = null
  await receive(step.text)
  return step.result ?? {}
})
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
    messageId: `SUP-${seq}-${Date.now()}`,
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
async function runAt(seconds: number) {
  clock.set(new Date((await lastAt()).getTime() + seconds * 1000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply, 1)
}

/** Respuestas de la IA que le llegaron al cliente (sin el aviso de privacidad). */
const replies = () => provider.texts().filter((x) => x.startsWith('Respuesta a:'))

async function traceReasons(): Promise<(string | null)[]> {
  const rows = await t.admin<{ reason: string | null }[]>`
    select t.reason from public.assistant_turn_traces t
    where t.tenant_id = ${A.tenantId} order by t.created_at`
  return rows.map((r) => r.reason)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app, 'Una respuesta por ráfaga')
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
  duringRun = null
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
  await t.admin`delete from public.inbound_dedup where tenant_id = ${A.tenantId}`
})

describe('mensajes seguidos: una sola respuesta ', () => {
  it('tres mensajes seguidos, el último mientras la IA piensa → UNA respuesta con los tres', async () => {
    await receive('Hola! estoy interesad@ en los apartamentos en Mirador del Parque')
    await receive('Precio de 3 habitaciones')
    duringRun = { text: 'y necesito 2 parqueaderos' }
    await runAt(8)
    // La IA pensó con los dos primeros, pero llegó el tercero: no sale nada (ni el aviso).
    expect(ai.runs).toHaveLength(1)
    expect(provider.texts()).toEqual([])
    expect(await traceReasons()).toEqual([SUPERSEDED_REASON])

    await runAt(8)
    expect(ai.runs.map((r) => r.inbound.text)).toEqual([
      'Hola! estoy interesad@ en los apartamentos en Mirador del Parque\nPrecio de 3 habitaciones',
      'Hola! estoy interesad@ en los apartamentos en Mirador del Parque\nPrecio de 3 habitaciones\ny necesito 2 parqueaderos',
    ])
    // UNA respuesta al cliente (el envío separa los párrafos con una línea en blanco).
    expect(replies().map((x) => x.replace(/\n+/g, '\n'))).toEqual([
      'Respuesta a: Hola! estoy interesad@ en los apartamentos en Mirador del Parque\nPrecio de 3 habitaciones\ny necesito 2 parqueaderos',
    ])
    // El aviso de privacidad (si aplica) sale una sola vez, con la respuesta buena.
    expect(provider.texts().length - replies().length).toBeLessThanOrEqual(1)
    // Nada queda pendiente: no hay un tercer turno.
    await runAt(10)
    expect(ai.runs).toHaveLength(2)
  })

  it('si el turno ya agendó (acción irreversible), su respuesta sale y lo nuevo va aparte', async () => {
    await receive('el lunes a las 3 me sirve')
    duringRun = { text: 'gracias!', result: { actions_performed: ['appointment_created'] } }
    await runAt(8)
    expect(replies()).toEqual(['Respuesta a: el lunes a las 3 me sirve'])
    await runAt(8)
    expect(replies()).toEqual(['Respuesta a: el lunes a las 3 me sirve', 'Respuesta a: gracias!'])
  })

  it('pasado el tope de la ventana (45 s) responde aunque el cliente siga escribiendo', async () => {
    await receive('uno')
    duringRun = { text: 'dos' }
    await runAt(46)
    expect(replies()).toEqual(['Respuesta a: uno'])
    await runAt(8)
    expect(replies()).toEqual(['Respuesta a: uno', 'Respuesta a: dos'])
  })
})
