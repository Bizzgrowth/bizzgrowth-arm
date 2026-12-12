import type { MessagingChannel, WhatsappNumber } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  type TestApp,
} from '../../../src/integrations/testing'
import { applyChannelEvent } from '../../../src/modules/whatsapp/channels'
import { watchChannelDowns } from '../../../src/modules/whatsapp/channels/down-watch'
import { applyStatus, getRow } from '../../../src/modules/whatsapp/channels/shared'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Aviso cuando un canal se CAE: una vez por caída (tras unos minutos de gracia, sin
 * avisar un parpadeo), visible en el panel (`downSince` de la vía) y en el monitor
 * (`channel_watch`), y un aviso de reconexión. Desconectarlo a mano no avisa. Correos ficticios.
 */

const TEAM = 'equipo@caidas.test'
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let channel = ''
let numberId = ''

const minutes = (n: number) => new Date(Date.now() + n * 60_000)
const mails = () => t.outbox.filter((m) => m.to === TEAM)
const route = async () => {
  const res = await A.client.get<WhatsappNumber>(`/v1/whatsapp/numbers/${numberId}`)
  expect(res.status).toBe(200)
  return res.body.data.routes.find((r) => r.id === channel)
}
const steps = async () =>
  t.admin<{ status: string; details: { event: string } }[]>`
    select status, details from public.monitor_process_logs
    where tenant_id = ${A.tenantId} and step = 'channel_watch' order by logged_at`

beforeAll(async () => {
  t = await buildTestApp()
  A = await registerTenant(t.app, 'Inmobiliaria Caídas')
  channel = await connectDefaultChannel(t, A.tenantId)
  const [row] = await t.admin<{ number_id: string }[]>`
    select number_id from public.whatsapp_channels where id = ${channel}`
  numberId = row?.number_id ?? ''
  const target = await A.client.post('/v1/tenant/ai-alerts/targets', { kind: 'email', value: TEAM })
  expect(target.status, JSON.stringify(target.body)).toBe(201)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('caída de un canal', () => {
  it('avisa UNA vez tras la gracia, se ve en el panel y en el monitor, y avisa la reconexión', async () => {
    await applyChannelEvent(t.deps, channel, { status: 'disconnected' })
    // Un parpadeo (menos que la gracia) no avisa.
    expect(await watchChannelDowns(t.deps, minutes(1))).toEqual({ down: 0, recovered: 0 })
    expect(mails()).toHaveLength(0)

    expect(await watchChannelDowns(t.deps, minutes(4))).toEqual({ down: 1, recovered: 0 })
    expect(mails()).toHaveLength(1)
    expect(mails()[0]?.subject).toMatch(/^Se desconectó WhatsApp/)
    expect((await route())?.downSince).toEqual(expect.any(String))
    // Sin repetir mientras siga caída.
    expect(await watchChannelDowns(t.deps, minutes(30))).toEqual({ down: 0, recovered: 0 })
    expect(mails()).toHaveLength(1)

    await applyChannelEvent(t.deps, channel, { status: 'connected' })
    expect(await watchChannelDowns(t.deps, minutes(31))).toEqual({ down: 0, recovered: 1 })
    expect(mails()).toHaveLength(2)
    expect(mails()[1]?.subject).toMatch(/volvió a conectarse$/)
    expect((await route())?.downSince).toBeNull()
    expect((await steps()).map((s) => [s.status, s.details.event])).toEqual([
      ['error', 'down'],
      ['ok', 'recovered'],
    ])
  })

  it('una caída que vuelve antes de la gracia no avisa nada', async () => {
    const before = mails().length
    await applyChannelEvent(t.deps, channel, { status: 'error' })
    await applyChannelEvent(t.deps, channel, { status: 'connected' })
    expect(await watchChannelDowns(t.deps, minutes(10))).toEqual({ down: 0, recovered: 0 })
    expect(mails()).toHaveLength(before)
  })

  it('desconectar a mano desde el panel no es una caída', async () => {
    const before = mails().length
    await t.deps.data.withSystem(async (tx) =>
      applyStatus(tx, await getRow(tx, channel), { status: 'disconnected', manual: true }),
    )
    const [row] = await t.admin<{ down_since: Date | null }[]>`
      select down_since from public.whatsapp_channels where id = ${channel}`
    expect(row?.down_since).toBeNull()
    expect(await watchChannelDowns(t.deps, minutes(10))).toEqual({ down: 0, recovered: 0 })
    expect(mails()).toHaveLength(before)
  })

  it('Instagram también: se marca, avisa y `GET /v1/channels` trae su downSince', async () => {
    const [ig] = await t.admin<{ id: string }[]>`
      insert into public.whatsapp_channels
        (tenant_id, channel_type, provider, name, status, account_handle, connected_at)
      values (${A.tenantId}, 'instagram', 'instagram', 'Instagram', 'connected', '@caidas', now())
      returning id`
    const id = ig?.id ?? ''
    const downSince = async () => {
      const res = await A.client.get<{ items: MessagingChannel[] }>('/v1/channels')
      expect(res.status).toBe(200)
      return res.body.data.items.find((c) => c.id === id)?.downSince ?? null
    }
    await applyChannelEvent(t.deps, id, { status: 'error' })
    // Caída recién marcada y todavía sin avisar: el panel no la muestra (como en WhatsApp).
    expect(await downSince()).toBeNull()
    const before = mails().length
    expect(await watchChannelDowns(t.deps, minutes(5))).toEqual({ down: 1, recovered: 0 })
    expect(mails()).toHaveLength(before + 1)
    expect(mails().at(-1)?.subject).toMatch(/^Se desconectó Instagram/)
    expect(await downSince()).toEqual(expect.any(String))
    await applyChannelEvent(t.deps, id, { status: 'connected' })
    expect(await watchChannelDowns(t.deps, minutes(6))).toEqual({ down: 0, recovered: 1 })
    expect(await downSince()).toBeNull()
  })
})
