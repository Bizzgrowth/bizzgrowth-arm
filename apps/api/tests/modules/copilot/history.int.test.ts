import {
  type CopilotHistoryList,
  type CopilotHistoryPage,
  type CopilotTeamMatch,
  copilotHistoryListSchema,
  copilotHistoryPageSchema,
  copilotTeamMatchSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Historial del copiloto en la Bandeja › «Copiloto» (solo lectura): el admin ve los chats
 * (directo de una persona y el grupo con su nombre) y cada hilo con pedidos, respuestas y propuestas
 * con su estado (pendiente / aplicada / cancelada / vencida); de quien no está autorizado solo un
 * «intento ignorado» sin texto. Asesor 403, solo lectura 404, otra inmobiliaria el mismo 404. Y el
 * aviso «esta persona es del equipo» en el chat de cliente con el mismo celular.
 */

const GROUP = '120363000000000777@g.us'
const LAURA = '+573001110077'

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let reader: Client
let memberId = ''
let direct = ''
let leadSame = ''
let leadOther = ''

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()

async function msg(
  chat: string,
  o: {
    dir: 'in' | 'out'
    text: string | null
    min: number
    member?: string | null
    status?: string
    reason?: string | null
    name?: string | null
    media?: object | null
  },
) {
  await t.admin`insert into public.copilot_messages
    (tenant_id, chat, member_id, direction, sender_name, text, status, reason, media, created_at)
    values (${A.tenantId}, ${chat}, ${o.member === undefined ? memberId : o.member}, ${o.dir},
      ${o.dir === 'in' ? (o.name === undefined ? 'Laura' : o.name) : null}, ${o.text},
      ${o.status ?? (o.dir === 'out' ? 'sent' : 'handled')}, ${o.reason ?? null},
      ${o.media ? t.admin.json(o.media as never) : null}, ${ago(o.min)}::timestamptz)`
}

async function proposal(
  chat: string,
  o: { status: string; min: number; expiresInMin: number; summary: string; result?: string },
) {
  await t.admin`insert into public.copilot_actions
    (tenant_id, chat, member_id, kind, payload, status, expires_at, result, created_at)
    values (${A.tenantId}, ${chat}, ${memberId}, 'edit_property',
      ${t.admin.json({ ops: [], ai: [], summary: o.summary } as never)}, ${o.status},
      ${ago(-o.expiresInMin)}::timestamptz, ${o.result ?? null}, ${ago(o.min)}::timestamptz)`
}

beforeAll(async () => {
  t = await buildTestApp()
  A = await registerTenant(t.app, 'Historial copiloto A')
  B = await registerTenant(t.app, 'Historial copiloto B')
  agent = (await addMember(t as unknown as IntApp, A.client, 'agent')).client
  reader = (await addMember(t as unknown as IntApp, A.client, 'read_only')).client
  const [m] = await t.admin<{ id: string }[]>`
    insert into public.copilot_members (tenant_id, name, phone, can_edit)
    values (${A.tenantId}, 'Laura', ${LAURA}, true) returning id`
  memberId = m?.id ?? ''
  direct = `directo:${memberId}`
  await t.admin`insert into public.ai_alert_targets (tenant_id, kind, value, label, topics)
    values (${A.tenantId}, 'group', ${GROUP}, 'Asesores Horizonte', ARRAY['copilot'])`
  // Chat directo: pedido, respuesta, propuestas (aplicada, cancelada, pendiente vigente y vencida).
  await msg(direct, { dir: 'in', text: 'Sube el precio del 406 a 2.500.000', min: 50 })
  await proposal(direct, {
    status: 'applied',
    min: 49,
    expiresInMin: -39,
    summary: 'Precio: 2.300.000 → 2.500.000',
    result: 'Guardado',
  })
  await msg(direct, { dir: 'out', text: 'Listo, quedó en 2.500.000', min: 48 })
  await proposal(direct, { status: 'cancelled', min: 40, expiresInMin: -30, summary: 'Portada' })
  await proposal(direct, { status: 'expired', min: 30, expiresInMin: -20, summary: 'Vencida' })
  await msg(direct, {
    dir: 'in',
    text: null,
    min: 12,
    media: { id: 'x', mime: 'image/jpeg' },
    status: 'ignored',
    reason: 'album',
  })
  await proposal(direct, { status: 'pending', min: 10, expiresInMin: 5, summary: 'Fotos nuevas' })
  // Grupo: un pedido y un intento de alguien no autorizado (sin texto).
  await msg(GROUP, { dir: 'in', text: '¿Citas de mañana?', min: 20 })
  // Pendiente cuyo plazo ya pasó (nadie dijo SÍ): se muestra «vencida».
  await proposal(GROUP, { status: 'pending', min: 15, expiresInMin: -5, summary: 'Cita' })
  await msg(GROUP, {
    dir: 'in',
    text: null,
    min: 5,
    member: null,
    name: 'Desconocido',
    status: 'ignored',
    reason: 'unknown_sender',
  })
  // Leads: uno con el celular de Laura (es del equipo) y otro cualquiera.
  const [l1] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, channel)
    values (${A.tenantId}, ${LAURA}, 'Laura (cliente)', 'whatsapp') returning id`
  const [l2] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, channel)
    values (${A.tenantId}, '+573001119999', 'Otro cliente', 'whatsapp') returning id`
  leadSame = l1?.id ?? ''
  leadOther = l2?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const thread = async (c: Client, chat: string) =>
  c.get<CopilotHistoryPage>(`/v1/tenant/copilot/history/thread?chat=${encodeURIComponent(chat)}`)

describe('lista de chats del copiloto', () => {
  it('el admin ve el chat directo (persona) y el grupo (su nombre), lo más reciente arriba', async () => {
    const res = await A.client.get<CopilotHistoryList>('/v1/tenant/copilot/history')
    expect(res.status).toBe(200)
    const { items } = copilotHistoryListSchema.parse(res.body.data)
    expect(items.map((i) => [i.kind, i.title])).toEqual([
      ['group', 'Asesores Horizonte'],
      ['direct', 'Laura'],
    ])
    const [group, dm] = items
    // Lo último del grupo fue un intento ignorado: no hay texto que mostrar.
    expect(group).toMatchObject({ lastFrom: 'ignored', lastText: null, requests: 1 })
    expect(group?.people).toEqual(['Laura'])
    expect(dm).toMatchObject({ pending: 1, requests: 1 })
  })

  it('otra inmobiliaria no ve nada', async () => {
    const res = await B.client.get<CopilotHistoryList>('/v1/tenant/copilot/history')
    expect(res.status).toBe(200)
    expect(res.body.data.items).toEqual([])
  })
})

describe('hilo del copiloto', () => {
  it('pedidos, respuestas y propuestas con su estado, en orden', async () => {
    const res = await thread(A.client, direct)
    expect(res.status).toBe(200)
    const page = copilotHistoryPageSchema.parse(res.body.data)
    expect(page.chat.title).toBe('Laura')
    expect(
      page.items.map((e) =>
        e.type === 'message'
          ? `${e.direction}:${e.text ?? (e.hasMedia ? 'foto' : '')}`
          : e.type === 'proposal'
            ? e.state
            : 'traza',
      ),
    ).toEqual([
      'in:Sube el precio del 406 a 2.500.000',
      'applied',
      'out:Listo, quedó en 2.500.000',
      'cancelled',
      'expired',
      'in:foto',
      'pending',
    ])
    const applied = page.items[1]
    expect(applied).toMatchObject({
      type: 'proposal',
      kind: 'edit_property',
      who: 'Laura',
      summary: 'Precio: 2.300.000 → 2.500.000',
      result: 'Guardado',
    })
    expect(page.nextBefore).toBeNull()
  })

  it('el intento de un no autorizado se ve como ignorado y sin texto', async () => {
    const page = copilotHistoryPageSchema.parse((await thread(A.client, GROUP)).body.data)
    const last = page.items.at(-1)
    expect(last).toMatchObject({ type: 'message', ignored: true, text: null, hasMedia: false })
    // La pendiente con el plazo vencido se ve «vencida» (y no cuenta como pendiente).
    expect(page.items[1]).toMatchObject({ type: 'proposal', state: 'expired' })
    expect(page.chat.pending).toBe(0)
    expect(page.chat.title).toBe('Asesores Horizonte')
  })

  it('pagina por fecha sin perder entradas', async () => {
    const first = copilotHistoryPageSchema.parse(
      (
        await A.client.get<CopilotHistoryPage>(
          `/v1/tenant/copilot/history/thread?chat=${encodeURIComponent(direct)}&limit=3`,
        )
      ).body.data,
    )
    expect(first.items).toHaveLength(3)
    expect(first.nextBefore).not.toBeNull()
    const rest = copilotHistoryPageSchema.parse(
      (
        await A.client.get<CopilotHistoryPage>(
          `/v1/tenant/copilot/history/thread?chat=${encodeURIComponent(direct)}&limit=10&before=${first.nextBefore}`,
        )
      ).body.data,
    )
    expect(rest.items.length + first.items.length).toBe(7)
  })

  it('asesor 403, solo lectura 404, otra inmobiliaria y chat inexistente 404', async () => {
    expect((await thread(agent, direct)).status).toBe(403)
    expect((await agent.get('/v1/tenant/copilot/history')).status).toBe(403)
    expect((await thread(reader, direct)).status).toBe(404)
    expect((await reader.get('/v1/tenant/copilot/history')).status).toBe(404)
    expect((await thread(B.client, direct)).status).toBe(404)
    expect((await thread(B.client, GROUP)).status).toBe(404)
    expect((await thread(A.client, 'directo:no-existe')).status).toBe(404)
    expect((await thread(A.client, 'chat inválido!')).status).toBe(400)
  })
})

describe('aviso «esta persona es del equipo»', () => {
  it('el cliente con el celular de una persona del copiloto lo indica con su chat', async () => {
    const res = await A.client.get<CopilotTeamMatch>(`/v1/tenant/copilot/history/lead/${leadSame}`)
    expect(res.status).toBe(200)
    expect(copilotTeamMatchSchema.parse(res.body.data).match).toEqual({
      memberName: 'Laura',
      chat: direct,
    })
    const other = await A.client.get<CopilotTeamMatch>(
      `/v1/tenant/copilot/history/lead/${leadOther}`,
    )
    expect(other.body.data.match).toBeNull()
  })

  it('otra inmobiliaria 404; asesor 403', async () => {
    expect((await B.client.get(`/v1/tenant/copilot/history/lead/${leadSame}`)).status).toBe(404)
    expect((await agent.get(`/v1/tenant/copilot/history/lead/${leadSame}`)).status).toBe(403)
  })
})
