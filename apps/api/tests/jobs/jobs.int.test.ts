import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../src/integrations/testing'
import {
  autoDespause,
  closeStaleConversations,
  escalateUnanswered,
  expirePendingApprovals,
  maintenanceCleanup,
  sendReminders,
} from '../../src/jobs/automations'
import { backoffMs, dispatchOutbox } from '../../src/jobs/outbox'
import { reminderMorning } from '../support/agenda-time'
import { cleanupTestData, registerTenant } from '../support/int-app'

const HOUR = 3_600_000
let t: TestApp
let A: string
let B: string
const provider = fakeProvider('meta')
const clock = testClock()

const enable = (tenant: string, type: string, config: Record<string, unknown>) =>
  t.admin`update public.tenant_automations set enabled = true, config = ${t.admin.json(config as never)}
    where tenant_id = ${tenant} and type = ${type}`

async function lead(tenant: string, phone: string, score = 0) {
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, score) values (${tenant}, ${phone}, 'Cliente', ${score}) returning id`
  return l?.id ?? ''
}

async function conversation(
  tenant: string,
  leadId: string,
  extra: { paused?: boolean; reason?: string | null; pausedAgo?: number } = {},
) {
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, bot_paused, bot_paused_reason, bot_paused_at)
    values (${tenant}, ${leadId}, ${extra.paused ?? false}, ${extra.reason ?? null},
            ${extra.pausedAgo ? new Date(Date.now() - extra.pausedAgo).toISOString() : null}) returning id`
  return c?.id ?? ''
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  A = (await registerTenant(t.app)).tenantId
  const b = await registerTenant(t.app)
  B = b.tenantId
  // B apaga los recordatorios en su nodo publicado (el único interruptor).
  await b.client.get('/v1/assistant')
  await b.client.patch('/v1/assistant/draft/nodes/reminders', {
    expectedRevision: 0,
    values: { enabled: false },
  })
  await b.client.post('/v1/assistant/publish', { expectedRevision: 1, note: 'Sin recordatorios' })
  await connectDefaultChannel(t, A, 'meta')
  await t.admin`update public.users set phone = '+573009990002' where tenant_id = ${A}`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  provider.state.permanentFail = false
  clock.set(new Date())
  await t.admin`delete from public.leads where tenant_id in (${A}, ${B})`
  await t.admin`update public.outbox_events set processed_at = now() where tenant_id in (${A}, ${B}) and processed_at is null`
})

describe('recordatorios (por defecto solo el final, 1 h antes)', () => {
  it('envía al asesor y al cliente, marca el flag y no repite; respeta tenants deshabilitados', async () => {
    // reloj fijo en franja (Ley 2300), citas agendadas con antelación.
    clock.set(reminderMorning())
    // Base compartida: las citas de otras inmobiliarias (seed, otros archivos) ya quedan avisadas.
    await t.admin`update public.appointments set reminder_24h_sent = true, reminder_1h_sent = true
      where tenant_id not in (${A}, ${B})`
    const now = clock.now().getTime()
    const iso = (ms: number) => new Date(now + ms).toISOString()
    const la = await lead(A, '+573001110001')
    const lb = await lead(B, '+573001110002')
    const [a24] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at)
      values (${A}, ${la}, ${iso(24 * HOUR)}, 'scheduled', ${iso(-48 * HOUR)}) returning id`
    const [a1] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at)
      values (${A}, ${la}, ${iso(HOUR)}, 'confirmed', ${iso(-48 * HOUR)}) returning id`
    await t.admin`insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at)
      values (${A}, ${la}, ${iso(24 * HOUR + 30 * 60_000)}, 'cancelled', ${iso(-48 * HOUR)}),
             (${B}, ${lb}, ${iso(24 * HOUR)}, 'scheduled', ${iso(-48 * HOUR)})`
    // por defecto solo el final (1 h antes) y con el SÍ/NO: la de mañana aún no recibe nada;
    // la de dentro de 1 h, su final con «¿Confirmas?» al cliente y el de siempre al asesor.
    expect(await sendReminders(t.deps)).toBe(1)
    const names = provider.sent.map((s) => `${s.template?.name}>${s.to}`)
    expect(names.sort()).toEqual(
      ['recordatorio_1h>+573009990002', 'recordatorio_24h_confirmar>+573001110001'].sort(),
    )
    const flags = await t.admin<
      { id: string; reminder_24h_sent: boolean; reminder_1h_sent: boolean }[]
    >`
      select id, reminder_24h_sent, reminder_1h_sent from public.appointments where id in (${a24?.id ?? ''}, ${a1?.id ?? ''})`
    expect(flags.find((f) => f.id === a24?.id)).toMatchObject({
      reminder_24h_sent: false,
      reminder_1h_sent: false,
    })
    expect(flags.find((f) => f.id === a1?.id)?.reminder_1h_sent).toBe(true)
    provider.clear()
    expect(await sendReminders(t.deps)).toBe(0)
    expect(provider.sent).toHaveLength(0)
  })
})

describe('auto-despausa', () => {
  it('reactiva pausas automáticas viejas sin respuesta humana; nunca la manual', async () => {
    await enable(A, 'auto_despause', { hours: 2 })
    const l1 = await lead(A, '+573001110010')
    const l2 = await lead(A, '+573001110011')
    const l3 = await lead(A, '+573001110012')
    const l4 = await lead(A, '+573001110013')
    const old = await conversation(A, l1, {
      paused: true,
      reason: 'escalation',
      pausedAgo: 3 * HOUR,
    })
    const manual = await conversation(A, l2, {
      paused: true,
      reason: 'manual',
      pausedAgo: 3 * HOUR,
    })
    const recent = await conversation(A, l3, {
      paused: true,
      reason: 'escalation',
      pausedAgo: HOUR / 2,
    })
    const human = await conversation(A, l4, {
      paused: true,
      reason: 'agent_reply',
      pausedAgo: 3 * HOUR,
    })
    const [u] = await t.admin<
      { id: string }[]
    >`select id from public.users where tenant_id = ${A} limit 1`
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, sender_user_id, created_at)
      values (${A}, ${human}, 'assistant', 'te atiendo yo', ${u?.id ?? ''}, now() - interval '30 minutes')`
    await t.admin`insert into public.escalations (tenant_id, lead_id, reason, status, created_at)
      values (${A}, ${l1}, 'user_request', 'open', now() - interval '5 hours')`

    // El total incluye otros tenants del seed con la automatización activa; se verifica A fila a fila.
    expect(await autoDespause(t.deps)).toBeGreaterThanOrEqual(1)
    const rows = await t.admin<{ id: string; bot_paused: boolean }[]>`
      select id, bot_paused from public.conversations where id in (${old}, ${manual}, ${recent}, ${human})`
    const paused = Object.fromEntries(rows.map((r) => [r.id, r.bot_paused]))
    expect(paused).toEqual({ [old]: false, [manual]: true, [recent]: true, [human]: true })
    const [esc] = await t.admin<
      { status: string }[]
    >`select status from public.escalations where lead_id = ${l1}`
    expect(esc?.status).toBe('closed')
  })
})

describe('conversaciones sin respuesta', () => {
  it('escala (una vez, con dedup) cuando el último mensaje del cliente supera el umbral', async () => {
    await enable(A, 'unanswered_escalation', { minutes: 30 })
    const l1 = await lead(A, '+573001110020')
    const l2 = await lead(A, '+573001110021')
    const c1 = await conversation(A, l1)
    const c2 = await conversation(A, l2)
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at) values
      (${A}, ${c1}, 'user', '¿hola?', now() - interval '45 minutes'),
      (${A}, ${c2}, 'user', 'hola', now() - interval '50 minutes'),
      (${A}, ${c2}, 'assistant', 'respuesta', now() - interval '49 minutes')`
    expect(await escalateUnanswered(t.deps)).toBe(1)
    const esc = await t.admin<{ lead_id: string; reason: string }[]>`
      select lead_id, reason from public.escalations where tenant_id = ${A} and lead_id in (${l1}, ${l2})`
    expect(esc).toEqual([{ lead_id: l1, reason: 'unanswered' }])
    expect(await escalateUnanswered(t.deps)).toBe(0)
  })
})

describe('aprobaciones vencidas', () => {
  it('cancela, emite evento y escala solo las vencidas del tenant habilitado', async () => {
    await enable(A, 'expire_approvals', { hours: 24 })
    await t.admin`update public.tenant_automations set enabled = false where tenant_id = ${B} and type = 'expire_approvals'`
    const la = await lead(A, '+573001110030')
    const lb = await lead(B, '+573001110031')
    const [old] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at)
      values (${A}, ${la}, now() + interval '2 days', 'pending_approval', now() - interval '30 hours') returning id`
    const [fresh] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at)
      values (${A}, ${la}, now() + interval '5 days', 'pending_approval', now() - interval '2 hours') returning id`
    const [other] = await t.admin<{ id: string }[]>`
      insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at)
      values (${B}, ${lb}, now() + interval '2 days', 'pending_approval', now() - interval '30 hours') returning id`
    expect(await expirePendingApprovals(t.deps)).toBe(1)
    const st = await t.admin<{ id: string; status: string }[]>`
      select id, status from public.appointments where id in (${old?.id ?? ''}, ${fresh?.id ?? ''}, ${other?.id ?? ''})`
    const by = Object.fromEntries(st.map((s) => [s.id, s.status]))
    expect(by).toEqual({
      [old?.id ?? '']: 'cancelled',
      [fresh?.id ?? '']: 'pending_approval',
      [other?.id ?? '']: 'pending_approval',
    })
    const [esc] = await t.admin<
      { reason: string }[]
    >`select reason from public.escalations where lead_id = ${la}`
    expect(esc?.reason).toBe('timeout')
    const [ev] = await t.admin<{ payload: { by: string } }[]>`
      select payload from public.outbox_events where tenant_id = ${A} and type = 'appointment.cancelled' and processed_at is null`
    expect(ev?.payload.by).toBe('system')
  })
})

describe('conversaciones abandonadas', () => {
  it('cierra las inactivas 24 h y escala si el lead tenía puntaje alto', async () => {
    const hot = await lead(A, '+573001110040', 80)
    const cold = await lead(A, '+573001110041', 10)
    const ch = await conversation(A, hot)
    const cc = await conversation(A, cold)
    const alive = await conversation(A, await lead(A, '+573001110042'))
    await t.admin`update public.conversations set started_at = now() - interval '30 hours' where id in (${ch}, ${cc})`
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at) values
      (${A}, ${ch}, 'user', 'x', now() - interval '30 hours'), (${A}, ${cc}, 'user', 'y', now() - interval '30 hours')`
    const r = await closeStaleConversations(t.deps, { tenantId: A })
    expect(r).toEqual({ conversations_closed: 2, escalations_created: 1 })
    const rows = await t.admin<
      { id: string; status: string }[]
    >`select id, status from public.conversations where id in (${ch}, ${cc}, ${alive})`
    expect(Object.fromEntries(rows.map((x) => [x.id, x.status]))).toEqual({
      [ch]: 'closed',
      [cc]: 'closed',
      [alive]: 'active',
    })
  })
})

describe('Horas de inactividad por inmobiliaria', () => {
  const setHours = (tenant: string, hours: number | string) =>
    t.admin`update public.tenants set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{inbox}',
      coalesce(settings->'inbox', '{}'::jsonb) || jsonb_build_object('stale_conversation_hours', ${JSON.stringify(hours)}::jsonb))
      where id = ${tenant}`

  async function oldConv(tenant: string, phone: string, hoursAgo: number) {
    const c = await conversation(tenant, await lead(tenant, phone))
    await t.admin`update public.conversations set started_at = now() - make_interval(hours => ${hoursAgo}::int) where id = ${c}`
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
      values (${tenant}, ${c}, 'user', 'x', now() - make_interval(hours => ${hoursAgo}::int))`
    return c
  }
  const statusOf = async (id: string) => {
    const [r] = await t.admin<
      { status: string }[]
    >`select status from public.conversations where id = ${id}`
    return r?.status
  }

  it('respeta el ajuste de cada tenant, con 24 h por defecto, y se aplica de inmediato', async () => {
    const a = await oldConv(A, '+573001110050', 30)
    const b = await oldConv(B, '+573001110051', 30)
    await setHours(A, 48)
    // A (48 h) conserva su chat; B (sin ajuste = 24 h) lo cierra. Un tenant no afecta al otro.
    await closeStaleConversations(t.deps)
    expect(await statusOf(a)).toBe('active')
    expect(await statusOf(b)).toBe('closed')
    // El admin baja A a 12 h: el siguiente ciclo ya lo cierra.
    await setHours(A, 12)
    await closeStaleConversations(t.deps)
    expect(await statusOf(a)).toBe('closed')
  })

  it('un valor corrupto o fuera de rango se acota (no rompe el ciclo)', async () => {
    const a = await oldConv(A, '+573001110052', 30)
    await setHours(A, 'abc')
    await closeStaleConversations(t.deps, { tenantId: A })
    expect(await statusOf(a)).toBe('closed')
    await t.admin`update public.conversations set status = 'active', ended_at = null where id = ${a}`
    await setHours(A, 100000)
    await closeStaleConversations(t.deps, { tenantId: A })
    expect(await statusOf(a)).toBe('active')
    await setHours(A, 24)
  })
})

describe('outbox', () => {
  beforeEach(async () => {
    await t.admin`update public.outbox_events set processed_at = now() where processed_at is null`
  })
  /** El reloj de la prueba debe ir por delante del now() de la base al insertar. */
  const tick = () => clock.set(new Date(Date.now() + 1000))
  it('ejecuta cada evento una vez; reintenta con backoff; dead-letter tras N intentos', async () => {
    await t.admin`insert into public.outbox_events (tenant_id, type, payload) values
      (${A}, 'lead.bot_paused', '{"leadId":"x"}'), (${A}, 'document.uploaded', '{"documentId":"y"}')`
    const calls: string[] = []
    let failing = true
    const handlers = {
      'lead.bot_paused': async () => {
        calls.push('paused')
      },
      'document.uploaded': async () => {
        calls.push('doc')
        if (failing) throw new Error('falla temporal')
      },
    }
    tick()
    const r1 = await dispatchOutbox(t.deps, { handlers })
    expect(r1).toEqual({ processed: 1, failed: 1, dead: 0 })
    // El fallido no está disponible hasta el backoff.
    expect((await dispatchOutbox(t.deps, { handlers })).processed).toBe(0)
    clock.set(new Date(Date.now() + backoffMs(1) + 1000))
    failing = false
    expect(await dispatchOutbox(t.deps, { handlers })).toEqual({ processed: 1, failed: 0, dead: 0 })
    expect([...calls].sort()).toEqual(['doc', 'doc', 'paused'])
    clock.set(new Date(Date.now() + 3_600_000))
    expect((await dispatchOutbox(t.deps, { handlers })).processed).toBe(0)

    // Dead-letter.
    await t.admin`insert into public.outbox_events (tenant_id, type, payload, attempts) values
      (${A}, 'document.uploaded', '{"documentId":"z"}', ${t.deps.env.JOB_OUTBOX_MAX_ATTEMPTS - 1})`
    failing = true
    clock.set(new Date(Date.now() + 2 * 3_600_000))
    const r = await dispatchOutbox(t.deps, { handlers })
    expect(r.dead).toBe(1)
    const [dead] = await t.admin<{ dead_at: Date | null; last_error: string }[]>`
      select dead_at, last_error from public.outbox_events where payload->>'documentId' = 'z'`
    expect(dead?.dead_at).not.toBeNull()
    expect(dead?.last_error).toContain('falla temporal')
  })

  it('manejadores reales: escalación nueva notifica al asesor (escalacion_humano) una sola vez', async () => {
    const l = await lead(A, '+573001110050')
    const [esc] = await t.admin<{ id: string }[]>`
      insert into public.escalations (tenant_id, lead_id, reason, reason_detail, priority) values (${A}, ${l}, 'user_request', 'Pide asesor', 'high') returning id`
    await t.admin`insert into public.outbox_events (tenant_id, type, payload) values
      (${A}, 'escalation.created', ${t.admin.json({ escalationId: esc?.id ?? '', deduplicated: false })}),
      (${A}, 'escalation.created', ${t.admin.json({ escalationId: esc?.id ?? '', deduplicated: true })})`
    tick()
    await dispatchOutbox(t.deps)
    const tpl = provider.sent.filter((s) => s.template?.name === 'escalacion_humano')
    expect(tpl).toHaveLength(1)
    expect(tpl[0]?.template?.params).toEqual([
      'Cliente',
      '+573001110050',
      expect.stringContaining('Pide asesor'),
      'ALTA',
    ])
  })

  it('mantenimiento: TTL de dedup y retención del outbox', async () => {
    await t.admin`insert into public.inbound_dedup (provider, message_id, tenant_id, received_at)
      values ('meta', ${`old-${Date.now()}`}, ${A}, now() - interval '5 days')`
    await t.admin`insert into public.outbox_events (tenant_id, type, payload, processed_at, created_at)
      values (${A}, 'lead.bot_paused', '{}', now() - interval '40 days', now() - interval '40 days')`
    // Stripe: se conserva ≥ 3 días aunque supere el TTL general (48 h); a los 5 días se borra.
    const keep = `evt_keep_${Date.now()}`
    const drop = `evt_drop_${Date.now()}`
    await t.admin`insert into public.inbound_dedup (provider, message_id, received_at)
      values ('stripe', ${keep}, now() - interval '60 hours'),
             ('stripe', ${drop}, now() - interval '5 days')`
    // registros del monitor de más de 90 días (por defecto) se purgan; los recientes no.
    const oldLog = `mon-old-${Date.now()}`
    const newLog = `mon-new-${Date.now()}`
    await t.admin`insert into public.monitor_process_logs (tenant_id, whatsapp_msg_id, step, status, logged_at)
      values (${A}, ${oldLog}, 'received', 'ok', now() - interval '100 days'),
             (${A}, ${newLog}, 'received', 'ok', now() - interval '10 days')`
    const r = await maintenanceCleanup(t.deps)
    expect(r.dedup).toBeGreaterThanOrEqual(2)
    expect(r.outbox).toBeGreaterThanOrEqual(1)
    expect(r.monitor).toBeGreaterThanOrEqual(1)
    const left = await t.admin<{ message_id: string }[]>`select message_id from public.inbound_dedup
      where provider = 'stripe' and message_id in (${keep}, ${drop})`
    expect(left.map((x) => x.message_id)).toEqual([keep])
    const logs = await t.admin<
      { id: string }[]
    >`select whatsapp_msg_id as id from public.monitor_process_logs
      where whatsapp_msg_id in (${oldLog}, ${newLog})`
    expect(logs.map((x) => x.id)).toEqual([newLog])
  })
})
