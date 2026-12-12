import type { AiAlertsConfig, AiAlertTarget, AiAlertTestResult } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import type { AgentUsageAttempt } from '../../../src/integrations/ai/client'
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
import { flushDueAlerts } from '../../../src/modules/ai-alerts/incidents'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { resetAiPlatform } from '../../support/ai-providers-fakes'
import { urls } from '../../support/db/helpers'
import { type Client, cleanupTestData, ORIGIN, registerTenant } from '../../support/int-app'
import { platformAdminClient } from '../../support/platform-admin'
import { addMember } from '../users/team.test-helper'

/*
 * si la IA falla, al cliente NO le llega nada; el equipo recibe UN aviso por
 * inmobiliaria y tipo de falla cada ventana (con el conteo y la lista de intentos fallidos) por
 * correo, celular y grupo de WhatsApp (por el número conectado), y otro cuando la IA vuelve. Los
 * destinos (plataforma e inmobiliaria) se crean, editan, apagan, borran y prueban desde el panel,
 * con auditoría, y el siguiente aviso respeta el cambio. Números y correos ficticios.
 */

const PHONE_TEAM = '+573009990001'
const PHONE_PLATFORM = '+573009990002'
const GROUP = '120363000000000001@g.us'
const provider = fakeProvider('evolution')
let failing = true
const FAILED: AgentUsageAttempt[] = [
  { provider: 'deepseek', model: 'deepseek-flash', ok: false, error: 'rate_limit' },
  { provider: 'openai', model: 'gpt-5-mini', ok: false, error: 'auth' },
]
const ai = fakeAi(() =>
  failing
    ? {
        fallback: true,
        reply_text: '¡Gracias por escribirnos! 🙌 Ya le paso tu mensaje a un asesor.',
        usage: {
          tokens_in: 0,
          tokens_out: 0,
          model: 'deepseek-flash',
          provider: '',
          attempts: FAILED,
        },
      }
    : {},
)
// Por delante del reloj real: los mensajes que guarda la base (now()) ya pasaron su espera.
const clock = testClock(new Date(Date.now() + 120_000))
let t: TestApp
let owner: ReturnType<typeof createSqlClient>
let platform: Client
let A: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let seq = 0

function inbound(from: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: channelA,
    provider: 'evolution',
    from,
    replyTo: from.slice(1),
    messageId: `ALERT-${seq}-${Date.now()}`,
    type: 'text',
    text: `hola ${seq}`,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente',
    timestamp: clock.now(),
  }
}
let channelA = ''

/** Un cliente nuevo escribe y el turno corre (la escalación pausa a cada cliente fallido). */
async function clientWrites() {
  const from = `+5730100${String(10_000 + seq).slice(-5)}`
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(inbound(from)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
  return from.slice(1)
}

const toTeam = () => provider.sent.filter((s) => s.to === PHONE_TEAM && s.kind === 'text')
const toPlatform = () => provider.sent.filter((s) => s.to === PHONE_PLATFORM && s.kind === 'text')
const toGroup = () => provider.sent.filter((s) => s.kind === 'group')

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock, env: { BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN } })
  owner = createSqlClient(urls().owner, { max: 1 })
  await resetAiPlatform(t.su)
  await t.su`delete from public.ai_alert_targets where tenant_id is null`
  platform = await platformAdminClient(t, owner)
  A = await registerTenant(t.app, 'Inmobiliaria Avisos IA')
  channelA = await connectDefaultChannel(t, A.tenantId)
  agent = (await addMember({ ...t, storageRoot: '' }, A.client, 'agent')).client
})

afterAll(async () => {
  await t.su`delete from public.ai_alert_targets where tenant_id is null`
  await t.su`update public.platform_ai_alerts set window_minutes = 15`
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('destinos desde el panel', () => {
  let teamPhone: AiAlertTarget
  it('la inmobiliaria crea, edita y prueba sus destinos (normaliza y valida)', async () => {
    const bad = await A.client.post('/v1/tenant/ai-alerts/targets', {
      kind: 'whatsapp',
      value: '123',
    })
    expect(bad.status).toBe(400)
    const phone = await A.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'whatsapp',
      value: '300 999 0001',
      label: 'Gerencia',
    })
    expect(phone.status, JSON.stringify(phone.body)).toBe(201)
    expect(phone.body.data).toMatchObject({ value: PHONE_TEAM, enabled: true })
    teamPhone = phone.body.data
    // Este archivo prueba las fallas de la IA: los destinos solo reciben ese tema.
    const group = await A.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'group',
      value: GROUP,
      topics: ['ai_failures'],
    })
    expect(group.status).toBe(201)
    const email = await A.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'email',
      value: 'Equipo@Avisos.test',
      topics: ['ai_failures'],
    })
    expect(email.body.data.value).toBe('equipo@avisos.test')
    const renamed = await A.client.patch<AiAlertTarget>(
      `/v1/tenant/ai-alerts/targets/${teamPhone.id}`,
      { label: 'Gerencia general' },
    )
    expect(renamed.body.data.label).toBe('Gerencia general')
    const test = await A.client.post<AiAlertTestResult>(
      `/v1/tenant/ai-alerts/targets/${teamPhone.id}/test`,
    )
    expect(test.body.data).toEqual({ status: 'sent' })
    expect(toTeam().at(-1)?.text).toMatch(/Prueba de los avisos del Empleado IA/)
    // por defecto recibe todo y la prueba lo dice.
    expect(teamPhone.topics).toEqual(['appointments', 'attention', 'ai_failures'])
    expect(toTeam().at(-1)?.text).toMatch(/Citas, Atención del equipo y Fallas de la IA/)
    const noTopics = await A.client.patch(`/v1/tenant/ai-alerts/targets/${teamPhone.id}`, {
      topics: [],
    })
    expect(noTopics.status).toBe(400)
    const onlyFailures = await A.client.patch<AiAlertTarget>(
      `/v1/tenant/ai-alerts/targets/${teamPhone.id}`,
      { topics: ['ai_failures'] },
    )
    expect(onlyFailures.body.data.topics).toEqual(['ai_failures'])
    const groups = await A.client.get<{ available: boolean; groups: { id: string }[] }>(
      '/v1/tenant/ai-alerts/groups',
    )
    expect(groups.body.data).toEqual({
      available: true,
      groups: [{ id: GROUP, name: 'Equipo de prueba' }],
    })
    const audit = await t.su<{ action: string }[]>`
      select action from public.audit_log where tenant_id = ${A.tenantId}
         and entity = 'ai_alert_target' order by created_at`
    expect(audit.map((a) => a.action)).toEqual([
      'ai_alert_target.created',
      'ai_alert_target.created',
      'ai_alert_target.created',
      'ai_alert_target.updated',
      'ai_alert_target.updated',
    ])
  })

  it('el asesor recibe 403 y la plataforma no ve los destinos de la inmobiliaria (ni al revés)', async () => {
    expect((await agent.get('/v1/tenant/ai-alerts')).status).toBe(403)
    const p = await platform.post<AiAlertTarget>('/platform/ai/alerts/targets', {
      kind: 'whatsapp',
      value: PHONE_PLATFORM,
      topics: ['appointments'],
    })
    expect(p.status).toBe(201)
    // la plataforma solo recibe fallas de la IA, pida lo que pida.
    expect(p.body.data.topics).toEqual(['ai_failures'])
    // El destino de la plataforma no existe para la inmobiliaria (mismo 404).
    expect((await A.client.del(`/v1/tenant/ai-alerts/targets/${p.body.data.id}`)).status).toBe(404)
    const mine = await A.client.get<AiAlertsConfig>('/v1/tenant/ai-alerts')
    expect(mine.body.data.targets.map((x) => x.kind).sort()).toEqual(['email', 'group', 'whatsapp'])
    expect(mine.body.data).toMatchObject({ windowMinutes: 15, emailConfigured: true })
    // Prueba de la plataforma: el WhatsApp necesita el número de una inmobiliaria.
    const none = await platform.post<AiAlertTestResult>(
      `/platform/ai/alerts/targets/${p.body.data.id}/test`,
      { tenantId: null },
    )
    expect(none.body.data.status).toBe('no_channel')
    const viaA = await platform.post<AiAlertTestResult>(
      `/platform/ai/alerts/targets/${p.body.data.id}/test`,
      { tenantId: A.tenantId },
    )
    expect(viaA.body.data.status).toBe('sent')
  })
})

describe('la IA falla: nada al cliente, aviso deduplicado y recuperación', () => {
  it('primer mensaje sin responder: aviso YA a todos los destinos con la lista de intentos', async () => {
    provider.clear()
    const client = await clientWrites()
    expect(provider.sent.filter((s) => s.to === client && s.kind !== 'presence')).toEqual([])
    const text = toTeam()[0]?.text ?? ''
    expect(text).toMatch(
      /^⚠️ La IA de Inmobiliaria Avisos IA no respondió 1 mensaje \(\d\d:\d\d\)\./,
    )
    expect(text).toContain(
      'Intentos fallidos:\n1) DeepSeek · deepseek-flash: sin saldo o límite de uso\n2) OpenAI · gpt-5-mini: clave inválida',
    )
    expect(text).toContain('/bandeja')
    expect(toPlatform()).toHaveLength(1)
    expect(toGroup()).toHaveLength(1)
    expect(t.outbox.some((m) => m.to === 'equipo@avisos.test')).toBe(true)
    const [esc] = await t.admin<{ reason_detail: string }[]>`
      select reason_detail from public.escalations where tenant_id = ${A.tenantId}`
    expect(esc?.reason_detail).toMatch(/^La IA no pudo responder: DeepSeek · deepseek-flash/)
  })

  it('dentro de la ventana no se repite; al cumplirse, un aviso con el conteo (respeta el destino apagado)', async () => {
    provider.clear()
    await clientWrites()
    await clientWrites()
    expect(toTeam()).toHaveLength(0)
    expect(await flushDueAlerts(t.deps, clock.now())).toBe(0)
    // El equipo apaga su celular desde el panel: el próximo aviso ya no le llega.
    const cfg = await A.client.get<AiAlertsConfig>('/v1/tenant/ai-alerts')
    const phone = cfg.body.data.targets.find((x) => x.kind === 'whatsapp')
    await A.client.patch(`/v1/tenant/ai-alerts/targets/${phone?.id}`, { enabled: false })
    clock.advance(15 * 60_000)
    expect(await flushDueAlerts(t.deps, clock.now())).toBe(1)
    expect(toTeam()).toHaveLength(0)
    expect(toPlatform()[0]?.text).toMatch(/no respondió 2 mensajes \(\d\d:\d\d–\d\d:\d\d\)/)
    expect(await flushDueAlerts(t.deps, clock.now())).toBe(0)
  })

  it('la ventana se edita en la consola y el grupo borrado deja de recibir', async () => {
    const win = await platform.patch<AiAlertsConfig>('/platform/ai/alerts', { windowMinutes: 5 })
    expect(win.body.data.windowMinutes).toBe(5)
    const cfg = await A.client.get<AiAlertsConfig>('/v1/tenant/ai-alerts')
    const group = cfg.body.data.targets.find((x) => x.kind === 'group')
    expect((await A.client.del(`/v1/tenant/ai-alerts/targets/${group?.id}`)).status).toBe(200)
    provider.clear()
    clock.advance(6 * 60_000)
    await clientWrites()
    expect(toPlatform()).toHaveLength(1)
    expect(toGroup()).toHaveLength(0)
    const audit = await t.su<{ action: string }[]>`
      select action from public.audit_log where entity in ('ai_alerts', 'ai_alert_target')
         and actor_type = 'platform' order by created_at`
    expect(audit.map((a) => a.action)).toContain('ai_alerts.window_updated')
  })

  it('la IA vuelve a responder: aviso de recuperación y la falla se cierra', async () => {
    failing = false
    provider.clear()
    const client = await clientWrites()
    expect(provider.sent.some((s) => s.to === client && s.kind === 'text')).toBe(true)
    expect(toPlatform()[0]?.text).toMatch(
      /✅ La IA de Inmobiliaria Avisos IA volvió a responder \(\d\d:\d\d\)\.\nDesde las \d\d:\d\d quedaron 4 mensajes sin respuesta\./,
    )
    const open =
      await t.su`select 1 from public.ai_failure_incidents where tenant_id = ${A.tenantId}`
    expect(open).toHaveLength(0)
    provider.clear()
    await clientWrites()
    expect(toPlatform()).toHaveLength(0)
  })
})
