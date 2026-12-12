import type { AiAlertTarget, CopilotConfig, CopilotMember } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Personas autorizadas del copiloto (Configuración › Notificaciones): solo el admin las
 * gestiona; agregar, editar (excluir, nivel), borrar, con auditoría; otra inmobiliaria recibe el
 * mismo 404; usuarios del equipo con celular como candidatos; y el tema «Copiloto» de los destinos
 * no se marca por defecto ni se ofrece para correos.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>

beforeAll(async () => {
  t = await buildTestApp()
  A = await registerTenant(t.app, 'Personas copiloto A')
  B = await registerTenant(t.app, 'Personas copiloto B')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('personas autorizadas', () => {
  let member: CopilotMember

  it('el admin agrega, edita y borra; queda en la auditoría sin el número completo', async () => {
    const res = await A.client.post<CopilotMember>('/v1/tenant/copilot/members', {
      name: 'Laura',
      phone: '+57 300 111 0001',
      canEdit: true,
    })
    expect(res.status).toBe(201)
    member = res.body.data
    expect(member).toMatchObject({
      phone: '+573001110001',
      status: 'authorized',
      canQuery: true,
      canEdit: true,
    })
    const dup = await A.client.post('/v1/tenant/copilot/members', {
      name: 'Otra',
      phone: '+573001110001',
    })
    expect(dup.status).toBe(409)
    const bad = await A.client.post('/v1/tenant/copilot/members', { name: 'Sin número' })
    expect(bad.status).toBe(400)

    const upd = await A.client.patch<CopilotMember>(`/v1/tenant/copilot/members/${member.id}`, {
      status: 'excluded',
      canEdit: false,
    })
    expect(upd.body.data).toMatchObject({ status: 'excluded', canEdit: false })

    const logs = await t.admin<{ action: string; diff: unknown }[]>`
      select action, diff from public.audit_log where tenant_id = ${A.tenantId}
        and entity = 'copilot_member' order by created_at`
    expect(logs.map((l) => l.action)).toEqual(['copilot_member.created', 'copilot_member.updated'])
    expect(JSON.stringify(logs)).not.toContain('3001110001')
  })

  it('vincular a un usuario del equipo (de esta inmobiliaria; uno ajeno es 404)', async () => {
    const ok = await A.client.patch<CopilotMember>(`/v1/tenant/copilot/members/${member.id}`, {
      userId: A.userId,
    })
    expect(ok.body.data.userId).toBe(A.userId)
    const cfg = await A.client.get<CopilotConfig>('/v1/tenant/copilot')
    expect(cfg.body.data.team.some((u) => u.userId === A.userId)).toBe(true)
    const foreign = await A.client.patch(`/v1/tenant/copilot/members/${member.id}`, {
      userId: B.userId,
    })
    expect(foreign.status).toBe(404)
    const off = await A.client.patch<CopilotMember>(`/v1/tenant/copilot/members/${member.id}`, {
      userId: null,
    })
    expect(off.body.data.userId).toBeNull()
  })

  it('otra inmobiliaria: no la ve y recibe el mismo 404', async () => {
    const cfg = await B.client.get<CopilotConfig>('/v1/tenant/copilot')
    expect(cfg.body.data.members).toEqual([])
    const res = await B.client.patch(`/v1/tenant/copilot/members/${member.id}`, { name: 'Xavier' })
    expect(res.status).toBe(404)
    expect((await B.client.del(`/v1/tenant/copilot/members/${member.id}`)).status).toBe(404)
  })

  it('solo el admin: un asesor no puede ver ni gestionar la lista', async () => {
    const agent = await addMember(t as unknown as IntApp, A.client, 'agent')
    expect((await agent.client.get('/v1/tenant/copilot')).status).toBe(403)
    const res = await agent.client.post('/v1/tenant/copilot/members', {
      name: 'Colado',
      phone: '+573001110099',
    })
    expect(res.status).toBe(403)
  })

  it('usuarios del equipo con celular aparecen para agregarlos con un clic', async () => {
    const cfg = await A.client.get<CopilotConfig>('/v1/tenant/copilot')
    expect(cfg.body.data.teamCandidates.some((c) => c.userId === A.userId)).toBe(true)
    expect(cfg.body.data.hasTargets).toBe(false)
    const del = await A.client.del(`/v1/tenant/copilot/members/${member.id}`)
    expect(del.status).toBe(200)
  })
})

describe('tema «Copiloto del equipo» en los destinos', () => {
  it('no se marca por defecto y no queda en un correo', async () => {
    const plain = await A.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'group',
      value: '120363000000000611@g.us',
    })
    expect(plain.body.data.topics).toEqual(['appointments', 'attention', 'ai_failures'])
    const group = await A.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'group',
      value: '120363000000000612@g.us',
      topics: ['copilot'],
    })
    expect(group.body.data.topics).toEqual(['copilot'])
    const mail = await A.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
      kind: 'email',
      value: 'equipo@ejemplo.test',
      topics: ['copilot', 'appointments'],
    })
    expect(mail.body.data.topics).toEqual(['appointments'])
  })
})
