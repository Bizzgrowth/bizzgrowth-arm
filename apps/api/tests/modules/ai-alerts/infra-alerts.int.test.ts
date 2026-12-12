import type {
  AiAlertTarget,
  InfraAlertsView,
  InfraReport,
  InfraReportResult,
  InfraTestResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { watchReports } from '../../../src/modules/ai-alerts/infra'
import { urls } from '../../support/db/helpers'
import { type Client, cleanupTestData, ORIGIN, registerTenant } from '../../support/int-app'
import { platformAdminClient } from '../../support/platform-admin'

/*
 * avisos del SERVIDOR: `scripts/vigilar.sh` reporta, la API aplica los umbrales del panel,
 * deduplica y avisa a los destinos de la plataforma con el tema `infra` (los mismos destinos y el
 * mismo envío de los avisos de la IA): un aviso al fallar, un recordatorio por ventana, otro al
 * recuperarse, y uno aparte si la propia vigilancia deja de reportar. Números ficticios.
 */

const PHONE = '+573009990101'
const GROUP = '120363000000000101@g.us'
const KEY = 's'.repeat(40)
const provider = fakeProvider('evolution')
const clock = testClock(new Date('2026-12-01T10:00:00Z'))
let t: TestApp
let owner: ReturnType<typeof createSqlClient>
let platform: Client
let tenant: Awaited<ReturnType<typeof registerTenant>>

const MIN = 60_000
const empty: InfraReport = { host: 'bizz', checks: [], metrics: {} }

async function report(body: Partial<InfraReport>, key: string | null = KEY) {
  const res = await t.app.request('/internal/infra/report', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({ ...empty, ...body }),
  })
  return { status: res.status, body: (await res.json()) as { data: InfraReportResult } }
}
const texts = () => provider.sent.filter((s) => s.to === PHONE && s.kind === 'text')
const view = async () => (await platform.get<InfraAlertsView>('/platform/infra/alerts')).body.data

beforeAll(async () => {
  t = await buildTestApp({ provider, clock, env: { BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN } })
  owner = createSqlClient(urls().owner, { max: 1 })
  await t.su`delete from public.ai_alert_targets where tenant_id is null`
  await t.su`delete from public.infra_alert_state`
  await t.su`update public.platform_infra_alerts set enabled = true, via_tenant_id = null,
    disk_percent = 85, memory_percent = 90, cert_days = 14, backup_hours = 26, repeat_minutes = 360,
    last_report_at = null`
  platform = await platformAdminClient(t, owner)
  tenant = await registerTenant(t.app, 'Inmobiliaria Avisos Servidor')
  await connectDefaultChannel(t, tenant.tenantId)
})

afterAll(async () => {
  await t.su`delete from public.ai_alert_targets where tenant_id is null`
  await t.su`delete from public.infra_alert_state`
  await t.su`update public.platform_infra_alerts set last_report_at = null`
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('quién puede reportar y quién ve los avisos', () => {
  it('sin clave de servicio o con una inválida: el mismo 401', async () => {
    expect((await report({}, null)).status).toBe(401)
    expect((await report({}, 'x'.repeat(40))).status).toBe(401)
  })

  it('la consola es solo de la plataforma: una inmobiliaria recibe el 404 genérico', async () => {
    expect((await tenant.client.get('/platform/infra/alerts')).status).toBe(404)
    expect((await tenant.client.patch('/platform/infra/alerts', { enabled: false })).status).toBe(
      404,
    )
  })

  it('el tema «Servidor» solo lo admiten los destinos de la plataforma', async () => {
    const mine = await tenant.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'whatsapp',
      value: '300 999 0199',
      topics: ['infra', 'appointments'],
    })
    expect(mine.status).toBe(201)
    expect(mine.body.data.topics).toEqual(['appointments'])
    const p = await platform.post<AiAlertTarget>('/platform/ai/alerts/targets', {
      kind: 'whatsapp',
      value: PHONE,
      topics: ['infra', 'ai_failures', 'appointments'],
    })
    expect(p.status).toBe(201)
    expect(p.body.data.topics).toEqual(['ai_failures', 'infra'])
    await tenant.client.del(`/v1/tenant/ai-alerts/targets/${mine.body.data.id}`)
  })
})

describe('un servicio o el disco falla: un aviso, recordatorio por ventana y recuperación', () => {
  it('abre el aviso con el umbral por defecto (85%) y lo manda al celular', async () => {
    provider.clear()
    const r = await report({
      checks: [
        {
          key: 'servicio:api',
          ok: false,
          level: 'critical',
          summary: 'El servicio api está caído',
        },
      ],
      metrics: { diskPercent: 91 },
    })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ opened: 2, recovered: 0, reminded: 0, enabled: true })
    expect(texts()).toHaveLength(1)
    const text = texts()[0]?.text ?? ''
    expect(text).toContain('Servidor bizz: 2 problemas')
    expect(text).toContain('El servicio api está caído')
    expect(text).toContain('Disco al 91%')
    expect(text).toContain('/plataforma/ia')
    const v = await view()
    expect(v.open.map((o) => o.key).sort()).toEqual(['disco', 'servicio:api'])
    expect(v.targets).toBe(1)
    expect(v.lastReportHost).toBe('bizz')
  })

  it('el mismo problema no se repite dentro de la ventana', async () => {
    provider.clear()
    clock.advance(10 * MIN)
    const r = await report({
      checks: [
        {
          key: 'servicio:api',
          ok: false,
          level: 'critical',
          summary: 'El servicio api está caído',
        },
      ],
      metrics: { diskPercent: 92 },
    })
    expect(r.body.data).toMatchObject({ opened: 0, reminded: 0 })
    expect(texts()).toHaveLength(0)
  })

  it('pasada la ventana (6 h) manda UN recordatorio con todo lo que sigue abierto', async () => {
    provider.clear()
    clock.advance(360 * MIN)
    const r = await report({
      checks: [
        {
          key: 'servicio:api',
          ok: false,
          level: 'critical',
          summary: 'El servicio api está caído',
        },
      ],
      metrics: { diskPercent: 92 },
    })
    expect(r.body.data).toMatchObject({ opened: 0, reminded: 2 })
    expect(texts()).toHaveLength(1)
    expect(texts()[0]?.text).toContain('Siguen sin resolverse:')
    expect((await view()).open.every((o) => o.notifyCount === 2)).toBe(true)
  })

  it('cambiar el umbral en el panel aplica YA: con 95% el disco al 92% se recupera', async () => {
    provider.clear()
    const patch = await platform.patch<InfraAlertsView>('/platform/infra/alerts', {
      diskPercent: 95,
    })
    expect(patch.status).toBe(200)
    expect(patch.body.data.thresholds.diskPercent).toBe(95)
    expect(patch.body.data.defaults.diskPercent).toBe(85)
    const r = await report({
      checks: [
        {
          key: 'servicio:api',
          ok: false,
          level: 'critical',
          summary: 'El servicio api está caído',
        },
      ],
      metrics: { diskPercent: 92 },
    })
    expect(r.body.data).toMatchObject({ recovered: 1, opened: 0 })
    expect(texts()[0]?.text).toContain('1 problema resuelto')
    expect(texts()[0]?.text).toContain('Disco al 92%')
    const bad = await platform.patch('/platform/infra/alerts', { diskPercent: 10 })
    expect(bad.status).toBe(400)
  })

  it('al volver todo a la normalidad avisa la recuperación del servicio', async () => {
    provider.clear()
    const r = await report({
      checks: [{ key: 'servicio:api', ok: true, level: 'critical', summary: 'api en marcha' }],
      metrics: { diskPercent: 40 },
    })
    expect(r.body.data).toMatchObject({ recovered: 1, opened: 0 })
    expect(texts()[0]?.text).toMatch(/✅ Servidor bizz: 1 problema resuelto/)
    expect((await view()).open).toEqual([])
  })
})

describe('umbrales de memoria, certificado y respaldos', () => {
  it('memoria, certificado y respaldo atrasado abren aviso; el externo sin configurar es solo atención', async () => {
    provider.clear()
    const r = await report({
      metrics: {
        memoryPercent: 95,
        certDaysLeft: 9,
        backupAgeHours: 40,
        externalBackup: { configured: false },
      },
    })
    expect(r.body.data.opened).toBe(4)
    const text = texts()[0]?.text ?? ''
    expect(text).toContain('Memoria al 95%')
    expect(text).toContain('vence en 9 días (aviso a los 14)')
    expect(text).toContain('último respaldo de la base es de hace 40 h (máximo 26 h)')
    expect(text).toContain('Respaldo externo sin configurar')
    const open = (await view()).open
    expect(open.find((o) => o.key === 'respaldo-externo')?.level).toBe('warn')
  })

  it('lo de «atención» se recuerda una vez al día, lo crítico cada 6 h', async () => {
    provider.clear()
    clock.advance(400 * MIN)
    const r = await report({
      metrics: {
        memoryPercent: 95,
        certDaysLeft: 9,
        backupAgeHours: 40,
        externalBackup: { configured: false },
      },
    })
    expect(r.body.data.reminded).toBe(3)
    expect(texts()[0]?.text).not.toContain('Respaldo externo sin configurar')
  })

  it('un respaldo externo configurado pero atrasado es crítico; al día, se cierra', async () => {
    provider.clear()
    const late = await report({
      metrics: { externalBackup: { configured: true, ageHours: 60 } },
    })
    expect(late.body.data.opened).toBe(1)
    expect((await view()).open.find((o) => o.key === 'respaldo-externo')?.level).toBe('critical')
    const fine = await report({
      metrics: { externalBackup: { configured: true, ageHours: 3 } },
    })
    expect(fine.body.data.recovered).toBe(1)
  })
})

describe('destinos, apagado y perro guardián', () => {
  it('con los avisos apagados se registra pero no se envía; al encenderlos sale lo pendiente', async () => {
    await t.su`delete from public.infra_alert_state`
    provider.clear()
    expect((await platform.patch('/platform/infra/alerts', { enabled: false })).status).toBe(200)
    const off = await report({ metrics: { memoryPercent: 97 } })
    expect(off.body.data).toMatchObject({ opened: 1, enabled: false })
    expect(texts()).toHaveLength(0)
    expect((await platform.patch('/platform/infra/alerts', { enabled: true })).status).toBe(200)
    const on = await report({ metrics: { memoryPercent: 97 } })
    expect(on.body.data.opened).toBe(1)
    expect(texts()).toHaveLength(1)
  })

  it('sin destinos el aviso queda abierto y sale en cuanto se agrega uno (grupo de WhatsApp)', async () => {
    await t.su`delete from public.infra_alert_state`
    await t.su`update public.ai_alert_targets set enabled = false where tenant_id is null`
    provider.clear()
    await report({ metrics: { memoryPercent: 97 } })
    expect(provider.sent.filter((s) => s.kind === 'text' || s.kind === 'group')).toHaveLength(0)
    expect((await view()).targets).toBe(0)
    const g = await platform.post<AiAlertTarget>('/platform/ai/alerts/targets', {
      kind: 'group',
      value: GROUP,
      label: 'Grupo de desarrollo',
      topics: ['infra'],
    })
    expect(g.status).toBe(201)
    await report({ metrics: { memoryPercent: 97 } })
    expect(provider.sent.filter((s) => s.kind === 'group')).toHaveLength(1)
    await t.su`update public.ai_alert_targets set enabled = true where tenant_id is null`
  })

  it('«Enviar prueba» llega a los destinos con el tema Servidor', async () => {
    provider.clear()
    const r = await platform.post<InfraTestResult>('/platform/infra/alerts/test', {})
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ targets: 2, sent: 2 })
    expect(texts()[0]?.text).toContain('Prueba de los avisos del servidor')
  })

  it('si la vigilancia deja de reportar, la propia API avisa; al volver, se recupera', async () => {
    await t.su`delete from public.infra_alert_state`
    provider.clear()
    await report({})
    clock.advance(30 * MIN)
    await watchReports(t.deps, clock.now())
    expect(texts()).toHaveLength(0)
    clock.advance(30 * MIN)
    await watchReports(t.deps, clock.now())
    expect(texts()).toHaveLength(1)
    expect(texts()[0]?.text).toContain('La vigilancia del servidor no reporta desde hace')
    await watchReports(t.deps, clock.now())
    expect(texts()).toHaveLength(1)
    const back = await report({})
    expect(back.body.data.recovered).toBe(1)
    expect(texts()).toHaveLength(2)
    expect(texts()[1]?.text).toContain('✅')
  })

  it('los cambios de ajustes quedan en la auditoría de plataforma', async () => {
    const rows = await t.su<{ action: string }[]>`
      select action from public.audit_log where entity = 'infra_alerts' order by created_at`
    expect(rows.length).toBeGreaterThanOrEqual(3)
    expect(rows.every((r) => r.action === 'infra_alerts.updated')).toBe(true)
  })
})
