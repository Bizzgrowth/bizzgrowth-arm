import type { Tenant, WhatsappNumber } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { channelAad, hashSecret } from '../../../src/modules/whatsapp/channels'
import { watchReception } from '../../../src/modules/whatsapp/reception/watch'
import { type Client, cleanupTestData, ORIGIN, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Vigilancia de RECEPCIÓN de la línea por QR (incidente: la sesión figuraba
 * abierta y enviaba, pero no recibía nada). Con el proveedor falso: zombi → reinicio → recupera
 * sin aviso; zombi persistente → aviso UNA vez + «Sin recepción» visible (también al asesor) →
 * aviso de recuperación; sin salientes no hay señal; umbral y encendido editables por el admin.
 * Números ficticios.
 */

const TEAM_PHONE = '+573009990135'
const SECRET = 'secreto-webhook'
const TOKEN = 'token-instancia'
const provider = fakeProvider('evolution')
const clock = testClock(new Date())
const base = clock.now().getTime()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let channel = ''
let numberId = ''
let conversation = ''
let seq = 0

const minutes = (n: number) => n * 60_000
const run = () => watchReception(t.deps, clock.now())
const toTeam = () => provider.sent.filter((s) => s.to === TEAM_PHONE && s.kind === 'text')
const reception = async () => {
  const [row] = await t.admin<{ since: Date | null; alerted_at: Date | null }[]>`
    select since, alerted_at from public.whatsapp_reception where channel_id = ${channel}`
  return row
}
const lostSince = async (c: Client) => {
  const res = await c.get<WhatsappNumber>(`/v1/whatsapp/numbers/${numberId}`)
  expect(res.status).toBe(200)
  return res.body.data.routes.find((r) => r.id === channel)?.receptionLostSince
}

/** Mensaje SALIENTE de la vía enviado hace `ago` ms (según el reloj de la prueba). */
async function sendOut(ago: number, opts: { echo?: boolean } = {}) {
  const at = new Date(clock.now().getTime() - ago)
  seq++
  await t.admin`
    insert into public.messages (tenant_id, conversation_id, role, content, whatsapp_message_id,
      delivery_status, channel_id, sent_at, created_at, human_via_provider)
    values (${A.tenantId}, ${conversation}, 'assistant', ${`respuesta ${seq}`}, ${`WAM-${seq}`},
      'sent', ${channel}, ${at}, ${at}, ${opts.echo ?? false})`
  return at
}

/** Webhook de Evolution firmado como el real (secreto de la vía + token de la instancia). */
function webhook(body: unknown) {
  return t.app.request(`/webhooks/whatsapp/evolution/${channel}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'x-webhook-secret': SECRET, apikey: TOKEN, 'content-type': 'application/json' },
  })
}
const ack = () =>
  webhook({
    event: 'messages.update',
    data: {
      keyId: `WAM-${seq}`,
      remoteJid: '573001110000@s.whatsapp.net',
      fromMe: true,
      status: 'DELIVERY_ACK',
    },
  })
const clientWrites = () =>
  webhook({
    event: 'messages.upsert',
    data: {
      key: { remoteJid: '573001110000@s.whatsapp.net', id: `IN-${++seq}`, fromMe: false },
      message: { conversation: 'hola' },
      messageTimestamp: Math.floor(clock.now().getTime() / 1000),
    },
  })

beforeAll(async () => {
  t = await buildTestApp({ provider, clock, env: { BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN } })
  A = await registerTenant(t.app, 'Inmobiliaria Recepción QR')
  channel = await connectDefaultChannel(t, A.tenantId)
  const creds = t.deps.cipher.encryptJson(
    { instanceToken: TOKEN, opsWithInstanceToken: true },
    channelAad(A.tenantId, channel),
  )
  await t.admin`update public.whatsapp_channels set credentials_encrypted = ${creds},
    webhook_secret_hash = ${hashSecret(SECRET)}, connected_at = ${new Date(base - minutes(120))}
    where id = ${channel}`
  const [row] = await t.admin<{ number_id: string }[]>`
    select number_id from public.whatsapp_channels where id = ${channel}`
  numberId = row?.number_id ?? ''
  const [lead] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A.tenantId}, '+573001110000', 'Ana')
    returning id`
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A.tenantId}, ${lead?.id ?? ''})
    returning id`
  conversation = conv?.id ?? ''
  const target = await A.client.post('/v1/tenant/ai-alerts/targets', {
    kind: 'whatsapp',
    value: '300 999 0135',
  })
  expect(target.status, JSON.stringify(target.body)).toBe(201)
  agent = (await addMember({ ...t, storageRoot: '' }, A.client, 'agent')).client
})

beforeEach(async () => {
  await t.admin`delete from public.messages where conversation_id = ${conversation}`
  await t.admin`delete from public.whatsapp_reception where channel_id = ${channel}`
  await t.admin`update public.whatsapp_channels set connected_at = ${new Date(base - minutes(120))}
    where id = ${channel}`
  clock.set(new Date(base))
  provider.clear()
  provider.state.restarts = 0
  provider.state.restartFails = false
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('sin falsos positivos', () => {
  it('sin salientes no hay señal (de madrugada nadie escribe)', async () => {
    clock.advance(minutes(60))
    expect(await run()).toMatchObject({ restarted: 0, alerted: 0 })
    expect(provider.state.restarts).toBe(0)
  })

  it('un saliente aún dentro del umbral (10 min) no dispara', async () => {
    await sendOut(minutes(5))
    expect((await run()).restarted).toBe(0)
  })

  it('si después del envío llegó cualquier evento de WhatsApp, la línea recibe', async () => {
    await sendOut(minutes(11))
    expect((await clientWrites()).status).toBe(200)
    expect((await run()).restarted).toBe(0)
  })

  it('los ecos del celular y SEND_MESSAGE no cuentan como señal ni como prueba', async () => {
    await sendOut(minutes(30), { echo: true })
    expect((await run()).restarted).toBe(0)
    await sendOut(minutes(11))
    await webhook({ event: 'send.message', data: { key: { id: `WAM-${seq}`, fromMe: true } } })
    expect((await run()).restarted).toBe(1)
  })
})

describe('sesión zombi', () => {
  it('detectada → se reinicia UNA vez → vuelven las confirmaciones → sin aviso', async () => {
    await sendOut(minutes(11))
    expect(await run()).toMatchObject({ restarted: 1, alerted: 0 })
    expect(provider.state.restarts).toBe(1)
    clock.advance(minutes(2))
    expect((await run()).restarted).toBe(0)
    expect(provider.state.restarts).toBe(1)
    expect((await ack()).status).toBe(200)
    clock.advance(minutes(2))
    expect(await run()).toMatchObject({ recovered: 1, alerted: 0 })
    expect(toTeam()).toHaveLength(0)
    expect((await reception())?.since).toBeNull()
    expect(await lostSince(A.client)).toBeNull()
  })

  it('persistente → aviso UNA vez y «Sin recepción» visible (también al asesor) → recuperación', async () => {
    const sentAt = await sendOut(minutes(12))
    await run()
    clock.advance(minutes(3))
    expect((await run()).alerted).toBe(0)
    clock.advance(minutes(3))
    expect((await run()).alerted).toBe(1)
    const [lost] = toTeam()
    expect(toTeam()).toHaveLength(1)
    expect(lost?.text).toContain('envía pero no recibe desde las')
    expect(lost?.text).toContain('Se intentó reiniciar sin éxito')
    expect(lost?.text).toContain('vuelve a vincular el QR en Conectores › Canales')
    expect(lost?.text).toContain('/conectores?tab=channels')
    expect(await lostSince(A.client)).toBe(sentAt.toISOString())
    expect(await lostSince(agent)).toBe(sentAt.toISOString())

    // Ni otro reinicio ni otro aviso mientras siga igual (aunque Evolution emita SEND_MESSAGE).
    await webhook({ event: 'send.message', data: { key: { id: 'X', fromMe: true } } })
    for (let i = 0; i < 3; i++) {
      clock.advance(minutes(10))
      expect(await run()).toMatchObject({ restarted: 0, alerted: 0, recovered: 0 })
    }
    expect(provider.state.restarts).toBe(1)
    expect(toTeam()).toHaveLength(1)

    // Se vuelve a vincular el QR (nueva conexión): mientras se comprueba no se ve el estado; si
    // tampoco recibe, vuelve a verse «Sin recepción» SIN otro aviso.
    await t.admin`update public.whatsapp_channels set connected_at = ${clock.now()}
      where id = ${channel}`
    expect(await lostSince(A.client)).toBeNull()
    clock.advance(minutes(6))
    await run()
    expect(await lostSince(A.client)).toBe(sentAt.toISOString())
    expect(toTeam()).toHaveLength(1)
    expect(provider.state.restarts).toBe(1)

    // Escribe un cliente: aviso de recuperación (uno) y estado limpio.
    expect((await clientWrites()).status).toBe(200)
    clock.advance(minutes(2))
    expect((await run()).recovered).toBe(1)
    expect(toTeam()).toHaveLength(2)
    expect(toTeam()[1]?.text).toContain('volvió a recibir')
    expect(await lostSince(agent)).toBeNull()
    clock.advance(minutes(4))
    await run()
    expect(toTeam()).toHaveLength(2)
  })

  it('si el proveedor rechaza el reinicio, avisa igual tras la espera', async () => {
    provider.state.restartFails = true
    await sendOut(minutes(15))
    expect((await run()).restarted).toBe(1)
    clock.advance(minutes(5))
    expect((await run()).alerted).toBe(1)
    expect(toTeam()[0]?.text).toContain('envía pero no recibe')
  })
})

describe('configuración en el panel (admin)', () => {
  const patch = (c: Client, whatsapp_reception: Record<string, unknown>) =>
    c.patch<Tenant>('/v1/tenant', { settings: { whatsapp_reception } })

  afterAll(async () => {
    await patch(A.client, { enabled: true, threshold_minutes: 10, restart_wait_minutes: 5 })
  })

  it('valores por defecto, validación y paridad de permisos', async () => {
    const got = await agent.get<Tenant>('/v1/tenant')
    expect(got.body.data.settings.whatsapp_reception).toEqual({
      enabled: true,
      threshold_minutes: 10,
      restart_wait_minutes: 5,
    })
    expect((await patch(agent, { enabled: false })).status).toBe(403)
    expect((await patch(A.client, { threshold_minutes: 1 })).status).toBe(400)
    expect((await patch(A.client, { otra: 1 })).status).toBe(400)
  })

  it('el umbral editable aplica en la siguiente revisión', async () => {
    const res = await patch(A.client, { threshold_minutes: 30 })
    expect(res.status).toBe(200)
    expect(res.body.data.settings.whatsapp_reception).toMatchObject({
      enabled: true,
      threshold_minutes: 30,
    })
    await sendOut(minutes(20))
    expect((await run()).restarted).toBe(0)
    clock.advance(minutes(11))
    expect((await run()).restarted).toBe(1)
  })

  it('apagada no vigila y cierra el incidente abierto sin avisar', async () => {
    await patch(A.client, { threshold_minutes: 10 })
    await sendOut(minutes(11))
    expect((await run()).restarted).toBe(1)
    await patch(A.client, { enabled: false })
    clock.advance(minutes(30))
    expect(await run()).toMatchObject({ checked: 0, alerted: 0 })
    expect((await reception())?.since).toBeNull()
    await sendOut(minutes(40))
    expect((await run()).restarted).toBe(0)
    expect(toTeam()).toHaveLength(0)
  })
})
