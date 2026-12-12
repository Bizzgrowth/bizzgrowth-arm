import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp, testClock } from '../../src/integrations/testing'
import { SCHEDULES, startJobs } from '../../src/jobs/index'
import { cleanupTestData, registerTenant } from '../support/int-app'

let t: TestApp
const clock = testClock()

beforeAll(async () => {
  t = await buildTestApp({ clock, constants: { JOB_OUTBOX_POLL_MS: 200 } })
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('pg-boss real (esquema pgboss, rol app_admin)', () => {
  it('arranca, crea colas y cron, despacha el outbox por LISTEN/sondeo y se detiene', async () => {
    const { tenantId } = await registerTenant(t.app)
    const jobs = await startJobs(t.deps)
    try {
      expect(t.deps.integrations.queue.kind).toBe('pgboss')
      const schedules = await t.admin<{ name: string }[]>`select name from pgboss.schedule`
      expect(schedules.map((s) => s.name).sort()).toEqual(SCHEDULES.map((s) => s.name).sort())
      const [owner] = await t.admin<{ owner: string }[]>`
        select tableowner as owner from pg_tables where schemaname = 'pgboss' limit 1`
      expect(owner?.owner).toBe('app_admin')
      // Salud real de la cola para /health.
      expect(t.deps.jobsHealth?.()).toBe('ok')

      clock.set(new Date(Date.now() + 5_000))
      await t.admin`insert into public.outbox_events (tenant_id, type, payload) values (${tenantId}, 'lead.bot_paused', '{}')`
      let processed = false
      for (let i = 0; i < 50 && !processed; i++) {
        await new Promise((r) => setTimeout(r, 100))
        const [row] = await t.admin<{ n: number }[]>`
          select count(*)::int as n from public.outbox_events where tenant_id = ${tenantId} and processed_at is null`
        processed = row?.n === 0
      }
      expect(processed).toBe(true)
    } finally {
      await jobs.stop()
    }
  }, 30_000)
})
