import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../src/integrations/testing'
import { sendColdFollowups } from '../../src/jobs/automations'
import { bogota, businessWeek } from '../support/agenda-time'
import {
  chatWith,
  coldHistory,
  enableAutomation,
  fakeAutomationsAi,
} from '../support/client-automations'
import { cleanupTestData, registerTenant } from '../support/int-app'

/*
 * SEGUIMIENTO ÚNICO de clientes fríos (RECORDATORIOS-MATRIZ.md §7): apagado = nada; uno
 * solo por conversación fría; horario legal (domingo/noche se aplaza al siguiente horario hábil);
 * exclusiones (equipo, excluido, spam, chat tomado, IA en pausa); ventana de 24 h de Meta sin
 * plantilla = no se envía y queda anotado; la IA decide si hubo intención real; aislamiento por
 * inmobiliaria.
 */

const DAY = 86_400_000
const W = businessWeek(4)
// Martes 10:00: el chat quedó frío el sábado (3 días) con los 2 días por defecto.
const TUE_10 = bogota(W.tue, '10:00')
const clock = testClock(TUE_10)
const provider = fakeProvider('evolution')
const auto = fakeAutomationsAi()
const ai = fakeAi()
ai.ai.automations = auto.client
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let M: string

const toPhone = (phone: string) => provider.sent.filter((s) => s.to === phone)
const coldMark = async (conversationId: string) =>
  (
    await t.admin<{ mark: { status: string; reason: string | null } | null }[]>`
      select context -> 'cold_followup' as mark from public.conversations where id = ${conversationId}`
  )[0]?.mark ?? null

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = await registerTenant(t.app)
  B = await registerTenant(t.app)
  const m = await registerTenant(t.app)
  M = m.tenantId
  await connectDefaultChannel(t, A.tenantId, 'evolution')
  await connectDefaultChannel(t, B.tenantId, 'evolution')
  await connectDefaultChannel(t, M, 'meta')
  await enableAutomation(t, A.tenantId, 'cold_followup', { days: 2 })
  await enableAutomation(t, M, 'cold_followup', { days: 2 })
  // B: apagada (valor por defecto) aunque tenga clientes fríos.
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  provider.clear()
  auto.followups.length = 0
  auto.state.followup = { send: true, text: '¡Hola Sofía! ¿Seguimos con tu búsqueda en Chapinero?' }
  clock.set(TUE_10)
})

describe('seguimiento de clientes fríos', () => {
  it('apagado = nada; encendido = UN mensaje del Empleado IA, auditado; nunca un segundo', async () => {
    const b = await chatWith(t, B.tenantId, TUE_10, coldHistory(3))
    const a = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await sendColdFollowups(t.deps)
    expect(toPhone(b.phone)).toHaveLength(0)
    expect(toPhone(a.phone)).toHaveLength(1)
    expect(toPhone(a.phone)[0]?.text).toContain('Chapinero')
    // La IA recibió el contexto del lead (sin el nombre del perfil) y el estilo.
    const req = auto.followups.find((r) => r.messages.some((m) => m.content.includes('Chapinero')))
    expect(req?.lead.name).toBe('Sofía')
    expect(req?.silent_days).toBe(3)
    const [msg] = await t.admin<{ role: string; details: Record<string, unknown> }[]>`
      select role, details from public.messages where conversation_id = ${a.conversationId}
        and details ->> 'automation' = 'cold_followup'`
    expect(msg).toMatchObject({ role: 'assistant', details: { automation: 'cold_followup' } })
    expect(await coldMark(a.conversationId)).toMatchObject({ status: 'sent' })
    const [audit] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'automation.cold_followup.sent'
        and entity_id = ${a.conversationId}`
    expect(audit?.n).toBe(1)
    // Otra pasada (y otra al día siguiente): no insiste.
    await sendColdFollowups(t.deps)
    clock.set(new Date(TUE_10.getTime() + DAY))
    await sendColdFollowups(t.deps)
    expect(toPhone(a.phone)).toHaveLength(1)
  })

  it('si el cliente responde y vuelve a quedar frío, puede recibir otro (uno por conversación fría)', async () => {
    const a = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await sendColdFollowups(t.deps)
    expect(toPhone(a.phone)).toHaveLength(1)
    // Responde el martes; el Empleado IA contesta; nada más hasta el viernes (3 días después).
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at) values
      (${A.tenantId}, ${a.conversationId}, 'user', 'Sí, muéstramelo', ${new Date(TUE_10.getTime() + 60_000).toISOString()}),
      (${A.tenantId}, ${a.conversationId}, 'assistant', 'Te lo envío', ${new Date(TUE_10.getTime() + 120_000).toISOString()})`
    clock.set(bogota(W.thu, '10:00'))
    await sendColdFollowups(t.deps)
    expect(toPhone(a.phone)).toHaveLength(1)
    clock.set(new Date(bogota(W.fri, '10:00').getTime() + 3600_000))
    await sendColdFollowups(t.deps)
    expect(toPhone(a.phone)).toHaveLength(2)
  })

  it('horario legal: domingo y de noche se APLAZA (sin marca) y sale el siguiente horario hábil', async () => {
    const sunday = new Date(Date.parse(`${W.mon}T15:00:00Z`) - DAY) // domingo 10:00 Bogotá
    const a = await chatWith(t, A.tenantId, sunday, coldHistory(3))
    clock.set(sunday)
    await sendColdFollowups(t.deps)
    expect(toPhone(a.phone)).toHaveLength(0)
    expect(await coldMark(a.conversationId)).toBeNull()
    clock.set(bogota(W.mon, '06:30'))
    await sendColdFollowups(t.deps)
    expect(toPhone(a.phone)).toHaveLength(0)
    clock.set(bogota(W.mon, '07:00'))
    await sendColdFollowups(t.deps)
    expect(toPhone(a.phone)).toHaveLength(1)
  })

  it('exclusiones: chat tomado, IA en pausa, spam, equipo y excluido → no sale y queda anotado', async () => {
    const taken = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await t.admin`update public.conversations set taken_by = ${A.userId}, taken_at = now() where id = ${taken.conversationId}`
    const paused = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await t.admin`update public.conversations set bot_paused = true, bot_paused_reason = 'manual', bot_paused_at = now() where id = ${paused.conversationId}`
    const spam = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await t.admin`update public.leads set spam_at = now() where id = ${spam.leadId}`
    const team = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await t.admin`update public.users set phone = ${team.phone} where id = ${A.userId}`
    const excluded = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await t.admin`insert into public.excluded_contacts (tenant_id, phone, reason, source)
      values (${A.tenantId}, ${excluded.phone}, 'pidió no recibir mensajes', 'opt_out')`
    await sendColdFollowups(t.deps)
    const cases: [typeof taken, string][] = [
      [taken, 'taken'],
      [paused, 'paused'],
      [spam, 'spam'],
      [team, 'team'],
      [excluded, 'excluded'],
    ]
    for (const [c, reason] of cases) {
      expect(toPhone(c.phone), reason).toHaveLength(0)
      expect(await coldMark(c.conversationId), reason).toMatchObject({ status: 'skipped', reason })
    }
    await t.admin`update public.users set phone = null where id = ${A.userId}`
  })

  it('saludos sueltos: no es candidata; la IA dice «sin intención» → no se envía', async () => {
    const hello = await chatWith(t, A.tenantId, TUE_10, [
      ['user', 'Hola', 3.1],
      ['assistant', '¡Hola! ¿En qué te ayudo?', 3],
    ])
    auto.state.followup = { send: false, text: '' }
    const vague = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await sendColdFollowups(t.deps)
    expect(toPhone(hello.phone)).toHaveLength(0)
    expect(await coldMark(hello.conversationId)).toBeNull()
    expect(toPhone(vague.phone)).toHaveLength(0)
    expect(await coldMark(vague.conversationId)).toMatchObject({ reason: 'no_intent' })
  })

  it('la IA falla → no se envía nada y queda anotado (sin reintentos en bucle)', async () => {
    auto.state.followup = new Error('proveedor caído')
    const a = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await sendColdFollowups(t.deps)
    expect(toPhone(a.phone)).toHaveLength(0)
    expect(await coldMark(a.conversationId)).toMatchObject({
      status: 'skipped',
      reason: 'ai_failed',
    })
  })

  it('API oficial fuera de 24 h sin plantilla: no se envía, no se llama a la IA y queda anotado', async () => {
    const m = await chatWith(t, M, TUE_10, coldHistory(3))
    await sendColdFollowups(t.deps)
    expect(toPhone(m.phone)).toHaveLength(0)
    expect(auto.followups).toHaveLength(0)
    expect(await coldMark(m.conversationId)).toMatchObject({ reason: 'window_closed' })
    const [audit] = await t.admin<
      { diff: Record<string, unknown> }[]
    >`select diff from public.audit_log
      where tenant_id = ${M} and action = 'automation.cold_followup.skipped' and entity_id = ${m.conversationId}`
    expect(audit?.diff).toMatchObject({ reason: 'window_closed' })
  })

  it('una visita activa por delante o un lead cerrado no reciben seguimiento', async () => {
    const withVisit = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await t.admin`insert into public.appointments (tenant_id, lead_id, scheduled_at, status)
      values (${A.tenantId}, ${withVisit.leadId}, ${bogota(W.thu, '11:00').toISOString()}, 'scheduled')`
    const won = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    await t.admin`update public.leads set status = 'won' where id = ${won.leadId}`
    await sendColdFollowups(t.deps)
    expect(toPhone(withVisit.phone)).toHaveLength(0)
    expect(toPhone(won.phone)).toHaveLength(0)
  })
})
