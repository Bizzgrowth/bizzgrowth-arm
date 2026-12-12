import type { CopilotMember } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { purgeCopilotData } from '../../../src/modules/copilot/retention'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Auditoría B5 (retención) y M8. el historial de personas autorizadas se CONSERVA
 * (registro de auditoría); solo se purgan a los 30 días los intentos de no autorizados y los
 * códigos (función `copilot_purge_retention`, migración 0486). M8 («Autorizar» a quien escribió no copia su LID: su nombre en WhatsApp no está
 * verificado; queda «Falta conectar» hasta que canjee un código).
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
const DAY = 86_400_000

beforeAll(async () => {
  t = await buildTestApp()
  A = await registerTenant(t.app, 'Retención copiloto')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('retención del copiloto', () => {
  it('Conserva pedidos, respuestas y propuestas; purga solo intentos de desconocidos (30 días)', async () => {
    const now = new Date()
    const at = (days: number) => new Date(now.getTime() - days * DAY)
    await t.admin`
      insert into public.copilot_messages (tenant_id, chat, direction, text, status, reason, created_at) values
        (${A.tenantId}, 'g@g.us', 'in', 'viejo', 'handled', null, ${at(400)}),
        (${A.tenantId}, 'g@g.us', 'out', 'respuesta vieja', 'sent', null, ${at(400)}),
        (${A.tenantId}, 'g@g.us', 'in', null, 'ignored', 'unknown_sender', ${at(31)}),
        (${A.tenantId}, 'g@g.us', 'in', null, 'ignored', 'pairing_failed', ${at(31)}),
        (${A.tenantId}, 'g@g.us', 'in', null, 'ignored', 'unknown_sender', ${at(10)})`
    const out = await purgeCopilotData(t.deps, now)
    expect(out).toMatchObject({ attempts: 2 })
    const left = await t.admin<{ text: string | null; reason: string | null }[]>`
      select text, reason from public.copilot_messages where tenant_id = ${A.tenantId}
      order by created_at, text`
    expect(left).toEqual([
      { text: 'respuesta vieja', reason: null },
      { text: 'viejo', reason: null },
      { text: null, reason: 'unknown_sender' },
    ])
  })

  it('una fecha futura no adelanta la purga', async () => {
    const future = new Date(Date.now() + 365 * DAY)
    expect(await purgeCopilotData(t.deps, future)).toMatchObject({ attempts: 0 })
  })
})

describe('autorizar a quien escribió (M8)', () => {
  it('el LID del intento no se copia: la persona queda «Falta conectar»', async () => {
    const res = await A.client.post<CopilotMember>('/v1/tenant/copilot/members', {
      name: 'Nombre real',
      lid: '445566778899',
    })
    expect(res.status).toBe(201)
    expect(res.body.data).toMatchObject({ lid: null, phone: null, lastSeenAt: null })
  })
})
