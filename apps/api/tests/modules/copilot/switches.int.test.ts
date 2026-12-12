import type { CopilotMember, CopilotPairingCode, CopilotSwitch } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { claimProposal } from '../../../src/modules/copilot/proposals'
import { addMember, type CopilotBench, copilotBench, GROUP_A } from '../../support/copilot'
import { cleanupTestData, type IntApp } from '../../support/int-app'
import { addMember as addTeamMember } from '../users/team.test-helper'

/*
 * ENCENDIDO / APAGADO con efecto inmediato («uno lo vincula, lo apaga, y uno pueda seguir
 * usándolo, damm peligroso»): interruptor por persona y general de la inmobiliaria, «Desconectar
 * WhatsApp», SÍ concurrente con el apagado, usuario del equipo desactivado (auditoría M1) y los
 * permisos de las rutas.
 */

let b: CopilotBench
let eva: CopilotMember
const EVA = '+573001110021'
let propertyId = ''

const ask = (text: string) => b.receive(b.mention(b.A, text, { phone: EVA }))
const editReply = (bedrooms: number) => (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [
    {
      action: 'edit_property',
      params: {
        property: String(req.properties.find((p) => p.title === 'Apto 101')?.ref),
        changes: { bedrooms },
      },
    },
  ],
})
async function bedrooms() {
  const [r] = await b.t.admin<{ bedrooms: number }[]>`
    select bedrooms from public.properties where id = ${propertyId}`
  return r?.bedrooms
}
async function proposals() {
  return b.t.admin<{ status: string }[]>`
    select status from public.copilot_actions where tenant_id = ${b.A.tenantId} order by created_at`
}
const setStatus = (status: 'authorized' | 'excluded') =>
  b.A.client.patch<CopilotMember>(`/v1/tenant/copilot/members/${eva.id}`, { status })
const setSwitch = (enabled: boolean, client = b.A.client) =>
  client.put<CopilotSwitch>('/v1/tenant/copilot/settings', { enabled })

beforeAll(async () => {
  b = await copilotBench()
  eva = await addMember(b.A.client, { name: 'Eva', phone: EVA, canEdit: true })
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 101', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca')
    returning id`
  propertyId = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.t.queue.clear()
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
  await b.t.admin`update public.properties set bedrooms = 0 where id = ${propertyId}`
  await setStatus('authorized')
  await setSwitch(true)
})

describe('interruptor por persona', () => {
  it('apagada: el siguiente mensaje se ignora sin IA y sin guardar el texto', async () => {
    expect((await setStatus('excluded')).body.data.status).toBe('excluded')
    await ask('¿qué tiene el 101?')
    expect(b.copilot.runs).toHaveLength(0)
    expect(b.said(GROUP_A)).toEqual([])
    const rows = await b.t.admin<{ text: string | null }[]>`
      select text from public.copilot_messages where tenant_id = ${b.A.tenantId}`
    expect(rows.every((r) => r.text === null)).toBe(true)
  })

  it('apagarla con una propuesta pendiente la cancela; el SÍ no ejecuta y encender no la revive', async () => {
    b.copilot.reply = editReply(3)
    await ask('pon 3 habitaciones al 101')
    expect((await proposals()).map((p) => p.status)).toEqual(['pending'])
    await setStatus('excluded')
    expect((await proposals()).map((p) => p.status)).toEqual(['cancelled'])
    await ask('sí')
    expect(await bedrooms()).toBe(0)
    await setStatus('authorized')
    await ask('sí')
    expect(b.said(GROUP_A).at(-1)).toBe('No tengo nada pendiente por confirmar.')
    expect(await bedrooms()).toBe(0)
    const [log] = await b.t.admin<{ diff: { status: unknown } }[]>`
      select diff from public.audit_log where entity_id = ${eva.id}
        and action = 'copilot_member.updated' order by created_at desc limit 1`
    expect(log?.diff.status).toEqual({ from: 'excluded', to: 'authorized' })
  })

  it('SÍ concurrente con el apagado: no ejecuta (la verificación bloquea la fila)', async () => {
    b.copilot.reply = editReply(5)
    await ask('pon 5 habitaciones al 101')
    const [pending] = await b.t.admin<{ id: string }[]>`
      select id from public.copilot_actions where tenant_id = ${b.A.tenantId} and status = 'pending'`
    let claim: Promise<string> = Promise.resolve('')
    // El admin apaga (transacción abierta) mientras llega el SÍ: el SÍ espera y ve el apagado.
    await b.t.admin.begin(async (tx) => {
      await tx`update public.copilot_members set status = 'excluded' where id = ${eva.id}`
      claim = claimProposal(b.t.deps, {
        id: pending?.id ?? '',
        tenantId: b.A.tenantId,
        memberId: eva.id,
        now: new Date(),
      })
      await new Promise((r) => setTimeout(r, 300))
    })
    expect(await claim).toBe('off')
    expect(await bedrooms()).toBe(0)
  })
})

describe('interruptor general de la inmobiliaria', () => {
  it('apagado: ignora todo (grupo y chat directo), cancela propuestas e invalida códigos', async () => {
    b.copilot.reply = editReply(4)
    await ask('pon 4 habitaciones al 101')
    const code = await b.A.client.post<CopilotPairingCode>(
      `/v1/tenant/copilot/members/${eva.id}/pairing-code`,
    )
    expect((await setSwitch(false)).body.data).toEqual({ enabled: false })
    expect((await b.A.client.get<CopilotSwitch>('/v1/tenant/copilot/settings')).body.data).toEqual({
      enabled: false,
    })
    expect((await proposals()).map((p) => p.status)).toEqual(['cancelled'])
    const [c] = await b.t.admin<{ status: string }[]>`
      select status from public.copilot_pairing_codes where member_id = ${eva.id}
      order by created_at desc limit 1`
    expect(c?.status).toBe('revoked')
    b.copilot.runs.splice(0)
    b.provider.clear()
    await ask('sí')
    await b.receive(b.msg(b.A, { isGroup: false, phone: EVA, text: 'hola' }))
    await b.receive(
      b.msg(b.A, {
        isGroup: false,
        phone: null,
        lid: '5550001',
        text: `COPILOTO ${code.body.data.code}`,
      }),
    )
    expect(b.copilot.runs).toHaveLength(0)
    expect(b.provider.sent).toEqual([])
    expect(await bedrooms()).toBe(0)
    const [log] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot.disabled'`
    expect(log?.n).toBe(1)
    // Encenderlo no revive la propuesta.
    await setSwitch(true)
    await ask('sí')
    expect(b.said(GROUP_A).at(-1)).toBe('No tengo nada pendiente por confirmar.')
  })
})

describe('desconectar WhatsApp', () => {
  it('borra el LID aprendido (no el celular del admin): el LID ya no se reconoce y el código viejo no sirve', async () => {
    const zoe = await addMember(b.A.client, { name: 'Zoe', phone: '+573001110022' })
    const c = (
      await b.A.client.post<CopilotPairingCode>(`/v1/tenant/copilot/members/${zoe.id}/pairing-code`)
    ).body.data
    const lid = '5550002'
    const direct = (text: string) => b.msg(b.A, { isGroup: false, phone: null, lid, text })
    await b.receive(direct(`COPILOTO ${c.code}`))
    b.copilot.reply = () => ({ intent: 'answer', text: 'Hola Zoe' })
    await b.receive(direct('hola'))
    expect(b.copilot.runs).toHaveLength(1)
    const pending = await b.A.client.post<CopilotPairingCode>(
      `/v1/tenant/copilot/members/${zoe.id}/pairing-code`,
    )
    const res = await b.A.client.post<CopilotMember>(
      `/v1/tenant/copilot/members/${zoe.id}/disconnect`,
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ lid: null, phone: '+573001110022', lastSeenAt: null })
    b.copilot.runs.splice(0)
    await b.receive(direct('¿qué tiene el 101?'))
    expect(b.copilot.runs).toHaveLength(0)
    b.provider.clear()
    await b.receive(direct(`COPILOTO ${c.code}`))
    await b.receive(direct(`COPILOTO ${pending.body.data.code}`))
    expect(b.said(`${lid}@lid`)).toEqual(
      Array(2).fill('Ese código no es válido o ya venció. Pide uno nuevo en la plataforma.'),
    )
    const [log] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where entity_id = ${zoe.id}
        and action = 'copilot_member.disconnected'`
    expect(log?.diff).toMatchObject({ lid: 'borrado' })
    expect(JSON.stringify(log)).not.toContain(lid)
  })
})

describe('rutas de los interruptores', () => {
  it('admin sí; asesor 403, «solo lectura» 404 (no ve Configuración); otra inmobiliaria 404', async () => {
    const agent = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'agent')
    const ro = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'read_only')
    for (const [c, denied] of [
      [agent.client, 403],
      [ro.client, 404],
    ] as const) {
      expect((await c.get('/v1/tenant/copilot/settings')).status).toBe(denied)
      expect((await setSwitch(false, c)).status).toBe(denied)
      expect((await c.post(`/v1/tenant/copilot/members/${eva.id}/disconnect`)).status).toBe(denied)
      const patch = await c.patch(`/v1/tenant/copilot/members/${eva.id}`, { status: 'excluded' })
      expect(patch.status).toBe(denied)
    }
    expect((await setSwitch(true)).status).toBe(200)
    expect((await b.B.client.post(`/v1/tenant/copilot/members/${eva.id}/disconnect`)).status).toBe(
      404,
    )
    expect(
      (await b.B.client.patch(`/v1/tenant/copilot/members/${eva.id}`, { status: 'excluded' }))
        .status,
    ).toBe(404)
    expect((await b.B.client.get<CopilotSwitch>('/v1/tenant/copilot/settings')).status).toBe(200)
  })
})

describe('usuario del equipo desactivado (auditoría M1)', () => {
  it('desactivarlo en Equipo apaga su persona (auditado) y no se puede vincular uno inactivo', async () => {
    const team = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'agent', 'Saliente')
    const p = await addMember(b.A.client, {
      name: 'Saliente',
      phone: '+573001110023',
      canEdit: true,
      userId: team.id,
    })
    expect((await b.A.client.post(`/v1/users/${team.id}/deactivate`)).status).toBe(200)
    const [row] = await b.t.admin<{ status: string }[]>`
      select status from public.copilot_members where id = ${p.id}`
    expect(row?.status).toBe('excluded')
    const [log] = await b.t.admin<{ diff: { why: string } }[]>`
      select diff from public.audit_log where entity_id = ${p.id}
        and action = 'copilot_member.updated' order by created_at desc limit 1`
    expect(log?.diff.why).toBe('usuario desactivado')
    const relink = await b.A.client.patch(`/v1/tenant/copilot/members/${eva.id}`, {
      userId: team.id,
    })
    expect(relink.status).toBe(404)
  })
})
