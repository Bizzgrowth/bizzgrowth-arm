import type { BillingOverview, LeadDetail, LeadListItem, Paginated } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { planLimitsEnabled } from '../../../src/modules/billing/guard'
import { botCtx, upsertLeadByPhone } from '../../../src/modules/messaging/store'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Leads del bot por encima del límite mensual del plan (esencial = 300/mes):
 * no se bloquean, quedan `overPlan`, cuentan en el uso y el admin recibe UN correo por mes y
 * umbral. Las altas manuales siguen con 402. Dos tenants: B nunca se ve afectado por A.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>

let seq = 0
const phone = () => `+57320${String(1_000_000 + seq++)}`

/**
 * Lead nuevo creado por el bot: el alta que hace el pipeline de WhatsApp al recibir un mensaje
 * (`upsertLeadByPhone`, la misma función y opciones). Desde SEC-27 la pasarela ya no crea leads
 * (update-lead actúa solo sobre el lead del turno), así que aquí se usa el camino real.
 */
async function botLead(tenantId: string, p = phone(), app: TestApp = t) {
  const res = await app.deps.data.withTenant(botCtx(tenantId), (tx) =>
    upsertLeadByPhone(tx, tenantId, p, 'Cliente WhatsApp', {
      planLimits: planLimitsEnabled(app.deps.env),
    }),
  )
  return { status: 200, lead_id: res.lead.id, is_new: res.isNew }
}

async function fill(tenantId: string, n: number) {
  await t.admin`insert into public.leads (tenant_id, phone)
    select ${tenantId}, '+5733' || lpad(g::text, 8, '0') || ${String(seq++)}
    from generate_series(1, ${n}) g`
}

const alerts = (tenantId: string) =>
  t.admin<{ threshold: number; count: number; limit: number }[]>`
    select (payload->>'threshold')::int as threshold, (payload->>'count')::int as count,
           (payload->>'limit')::int as "limit"
    from public.outbox_events where tenant_id = ${tenantId} and type = 'billing.lead_quota_alert'
    order by created_at`

async function drainOutbox() {
  t.clock.set(new Date(Date.now() + 1000))
  for (let i = 0; i < 20; i++) {
    const r = await dispatchOutbox(t.deps, { limit: 100 })
    if (r.processed + r.failed + r.dead === 0) return
  }
}

beforeAll(async () => {
  // aplica solo con los límites de plan ENCENDIDOS (por defecto apagados: ver el final).
  t = await buildTestApp({ env: { PLAN_LIMITS_ENABLED: 'true' } })
  A = await registerTenant(t.app)
  B = await registerTenant(t.app)
  await drainOutbox()
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('leads del bot sobre el límite mensual', () => {
  it('al llegar al 80 % se registra UN aviso (umbral 80)', async () => {
    await fill(A.tenantId, 239)
    const manual = await A.client.post<LeadDetail>('/v1/leads', {
      dataAuthorization: true,
      phone: phone(),
    })
    expect(manual.status).toBe(201)
    expect(manual.body.data.overPlan).toBe(false)
    expect(await alerts(A.tenantId)).toEqual([{ threshold: 80, count: 240, limit: 300 }])
    // Otro lead más en el mismo umbral: no repite el aviso.
    expect((await botLead(A.tenantId)).status).toBe(200)
    expect(await alerts(A.tenantId)).toHaveLength(1)
  })

  it('manual: el 300 entra, el 301 responde 402 PLAN_LIMIT (como antes)', async () => {
    await fill(A.tenantId, 58) // 241 + 58 = 299
    expect(
      (await A.client.post('/v1/leads', { dataAuthorization: true, phone: phone() })).status,
    ).toBe(201)
    const blocked = await A.client.post('/v1/leads', { dataAuthorization: true, phone: phone() })
    expect(blocked.status).toBe(402)
    expect(blocked.body.error).toMatchObject({
      code: 'PLAN_LIMIT',
      details: { resource: 'leadsPerMonth', current: 300, limit: 300 },
    })
    expect((await alerts(A.tenantId)).map((a) => a.threshold)).toEqual([80, 100])
  })

  it('bot: NO se bloquea; el lead queda overPlan y se ve en ficha y listado', async () => {
    const known = phone()
    const first = await botLead(A.tenantId, known)
    expect(first).toMatchObject({ status: 200, is_new: true })
    const second = await botLead(A.tenantId)
    expect(second.is_new).toBe(true)
    const [row] = await t.admin<{ over_plan: boolean; source: string }[]>`
      select over_plan, source from public.leads where id = ${first.lead_id}`
    expect(row).toEqual({ over_plan: true, source: 'whatsapp' })
    const detail = await A.client.get<LeadDetail>(`/v1/leads/${first.lead_id}`)
    expect(detail.body.data.overPlan).toBe(true)
    const [{ phone: p2 } = { phone: '' }] = await t.admin<{ phone: string }[]>`
      select phone from public.leads where id = ${second.lead_id}`
    const list = await A.client.get<Paginated<LeadListItem>>(
      `/v1/leads?search=${encodeURIComponent(p2)}`,
    )
    expect(list.body.data.items.map((l) => [l.id, l.overPlan])).toEqual([[second.lead_id, true]])
    // Un lead existente que vuelve a escribir no es un alta: no cambia nada.
    const again = await botLead(A.tenantId, known)
    expect(again).toMatchObject({ status: 200, is_new: false, lead_id: first.lead_id })
    // Sin aviso nuevo (seguimos en el umbral 100 hasta 450).
    expect((await alerts(A.tenantId)).map((a) => a.threshold)).toEqual([80, 100])
    // Evento de dominio lead.created con la marca (webhooks).
    const [ev] = await t.admin<{ payload: Record<string, unknown> }[]>`
      select payload from public.outbox_events
      where tenant_id = ${A.tenantId} and type = 'lead.created'
        and payload->>'leadId' = ${first.lead_id}`
    expect(ev?.payload).toEqual({ leadId: first.lead_id, source: 'whatsapp', overPlan: true })
  })

  it('uso del mes: cuenta los fuera de plan; B no se ve afectado', async () => {
    const a = await A.client.get<BillingOverview>('/v1/billing')
    expect(a.body.data.usage).toMatchObject({ leadsThisMonth: 302, leadsOverPlanThisMonth: 2 })
    const bLead = await botLead(B.tenantId)
    const [rowB] = await t.admin<{ over_plan: boolean }[]>`
      select over_plan from public.leads where id = ${bLead.lead_id}`
    expect(rowB?.over_plan).toBe(false)
    const b = await B.client.get<BillingOverview>('/v1/billing')
    expect(b.body.data.usage).toMatchObject({ leadsThisMonth: 1, leadsOverPlanThisMonth: 0 })
    expect(await alerts(B.tenantId)).toEqual([])
  })

  it('correo al admin de A por cada umbral (vía outbox), ninguno al de B', async () => {
    t.outbox.length = 0
    await drainOutbox()
    // Solo los avisos de cuota de leads (el admin puede recibir otros correos en segundo plano,
    // p. ej. avisos de seguridad del inicio de sesión).
    const quota = (m: { subject: string }) => /leads/i.test(m.subject)
    const toA = t.outbox.filter((m) => m.to === A.email && quota(m))
    // El orden de despacho del outbox no está garantizado: se busca cada aviso por su asunto.
    const at80 = toA.filter((m) => m.subject.includes('llevas el 80 % de los leads'))
    const at100 = toA.filter((m) => m.subject.includes('alcanzaste el límite de leads'))
    expect([toA.length, at80.length, at100.length]).toEqual([2, 1, 1])
    expect(at100[0]?.text).toContain('300 de 300 leads')
    expect(at100[0]?.text).toContain('fuera de plan')
    expect(at100[0]?.text).toContain('/settings?tab=billing')
    expect(t.outbox.some((m) => m.to === B.email && quota(m))).toBe(false)
  })

  it('umbral 150: un aviso nuevo al cruzarlo (y solo uno)', async () => {
    await fill(A.tenantId, 147) // 302 + 147 = 449
    await botLead(A.tenantId) // 450 = 150 %
    await botLead(A.tenantId)
    expect((await alerts(A.tenantId)).map((a) => a.threshold)).toEqual([80, 100, 150])
    // El contador del aviso es por mes: no se puede reiniciar desde app_user.
    const [usage] = await t.admin<{ count: number }[]>`
      select count from public.tenant_usage
      where tenant_id = ${A.tenantId} and metric = 'lead_quota_alert'`
    expect(usage?.count).toBe(150)
  })
})

describe('límites de plan APAGADOS (por defecto): nada de cuota', () => {
  it('sobre 300 leads: manual 201, bot sin marca, sin avisos ni correos de umbral', async () => {
    const off = await buildTestApp()
    try {
      const T = await registerTenant(off.app)
      await off.admin`insert into public.leads (tenant_id, phone)
        select ${T.tenantId}, '+5735' || lpad(g::text, 8, '0') from generate_series(1, 300) g`
      expect(
        (await T.client.post('/v1/leads', { dataAuthorization: true, phone: phone() })).status,
      ).toBe(201)
      const bot = await botLead(T.tenantId, phone(), off)
      expect(bot.is_new).toBe(true)
      const [row] = await off.admin<{ over_plan: boolean }[]>`
        select over_plan from public.leads where id = ${bot.lead_id}`
      expect(row?.over_plan).toBe(false)
      expect(await alerts(T.tenantId)).toEqual([])
      const ov = await T.client.get<BillingOverview>('/v1/billing')
      expect(ov.body.data).toMatchObject({ planLimitsEnabled: false })
      expect(ov.body.data.usage.leadsOverPlanThisMonth).toBe(0)
    } finally {
      await off.close()
    }
  })
})
