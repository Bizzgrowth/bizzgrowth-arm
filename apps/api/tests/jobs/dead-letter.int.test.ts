import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp, testClock } from '../../src/integrations/testing'
import { reportDeadLetter } from '../../src/jobs/dead-letter'
import { dispatchOutbox } from '../../src/jobs/outbox'
import { cleanupTestData, registerTenant } from '../support/int-app'

/*
 * COLA MUERTA: un evento del outbox que agota sus intentos deja un registro en el monitor
 * de la inmobiliaria (qué no se completó, SIN el error técnico), avisa a la plataforma (tema
 * `infra`, con el error) y a la inmobiliaria solo si le afecta (tema `attention`, texto genérico).
 * Sin tormentas: el mismo tipo avisa una vez por ventana. Correos ficticios.
 */

const PLATFORM = 'plataforma@cola-muerta.test'
const TEAM = 'equipo@cola-muerta.test'
const SECRET_ERROR = 'connect ECONNREFUSED 10.0.0.7:5432 (pool interno)'
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>

const mailsTo = (to: string) => t.outbox.filter((m) => m.to === to)
const steps = async () =>
  t.admin<{ status: string; details: Record<string, unknown> }[]>`
    select status, details from public.monitor_process_logs
    where tenant_id = ${A.tenantId} and step = 'dead_letter' order by logged_at`

async function deadEvent(type: string, payload: Record<string, unknown>) {
  await t.admin`insert into public.outbox_events (tenant_id, type, payload, attempts) values
    (${A.tenantId}, ${type}, ${JSON.stringify(payload)}::jsonb, ${t.deps.env.JOB_OUTBOX_MAX_ATTEMPTS - 1})`
  clock.set(new Date(Date.now() + 60_000))
  const fail = async () => {
    throw new Error(SECRET_ERROR)
  }
  return dispatchOutbox(t.deps, { handlers: { [type]: fail } })
}

beforeAll(async () => {
  t = await buildTestApp({ clock })
  A = await registerTenant(t.app, 'Inmobiliaria Cola Muerta')
  await t.admin`insert into public.ai_alert_targets (tenant_id, kind, value, topics)
    values (null, 'email', ${PLATFORM}, array['infra']::text[]),
           (${A.tenantId}, 'email', ${TEAM}, array['attention']::text[])`
})

afterAll(async () => {
  await t.admin`delete from public.ai_alert_targets where value = ${PLATFORM}`
  await cleanupTestData(t.admin)
  await t.close()
})

describe('cola muerta', () => {
  it('outbox: monitor sin detalles internos, error solo a la plataforma, aviso genérico a la inmobiliaria', async () => {
    const r = await deadEvent('message.outbound_requested', {
      conversationId: '00000000-0000-4000-8000-000000000001',
      messageId: '00000000-0000-4000-8000-000000000002',
    })
    expect(r.dead).toBe(1)

    const [step] = await steps()
    expect(step).toMatchObject({
      status: 'error',
      details: {
        source: 'outbox',
        kind: 'message.outbound_requested',
        label: 'Enviar una respuesta del equipo al cliente',
        platformAlerted: true,
        tenantAlerted: true,
      },
    })
    expect(JSON.stringify(step?.details)).not.toContain('ECONNREFUSED')

    const platform = mailsTo(PLATFORM)
    expect(platform).toHaveLength(1)
    expect(platform[0]?.text).toContain(SECRET_ERROR)
    expect(platform[0]?.text).toContain('Inmobiliaria Cola Muerta')
    const team = mailsTo(TEAM)
    expect(team).toHaveLength(1)
    expect(team[0]?.text).toContain('Enviar una respuesta del equipo al cliente')
    expect(team[0]?.text).not.toContain('ECONNREFUSED')
    expect(team[0]?.text).not.toContain('10.0.0.7')
  })

  it('sin tormentas: el mismo tipo dentro de la ventana solo queda en el monitor', async () => {
    await deadEvent('message.outbound_requested', {
      conversationId: '00000000-0000-4000-8000-000000000003',
      messageId: '00000000-0000-4000-8000-000000000004',
    })
    expect(mailsTo(PLATFORM)).toHaveLength(1)
    expect(mailsTo(TEAM)).toHaveLength(1)
    const all = await steps()
    expect(all).toHaveLength(2)
    expect(all[1]?.details).toMatchObject({ platformAlerted: false, tenantAlerted: false })
  })

  it('lo que no afecta a la inmobiliaria solo avisa a la plataforma', async () => {
    await reportDeadLetter(t.deps, {
      source: 'job',
      kind: 'maintenance-cleanup',
      tenantId: A.tenantId,
      error: 'disco lleno',
    })
    expect(mailsTo(PLATFORM)).toHaveLength(2)
    expect(mailsTo(TEAM)).toHaveLength(1)
    const last = (await steps()).at(-1)
    expect(last?.details).toMatchObject({
      kind: 'maintenance-cleanup',
      label: 'Una tarea en segundo plano',
      platformAlerted: true,
      tenantAlerted: false,
    })
  })
})
