import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { addMember, type CopilotBench, copilotBench, GROUP_A, LAURA } from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'

/*
 * Más acciones del registro: propietario (existente o nuevo, solo nivel de cambios), ver,
 * quitar y poner de portada fotos, varios cambios + propietario en UN solo SÍ, enviar un mensaje
 * mejorado dentro de la ventana, tomar/soltar un chat y asignar una escalación (con usuario
 * vinculado).
 */

let b: CopilotBench
let propId = ''
const LINKED = '+573001110088'
const pRef = (req: CopilotRunRequest) =>
  String(req.properties.find((p) => p.title === 'Apto 406')?.ref)
const lRef = (req: CopilotRunRequest, name: string) =>
  String(req.leads.find((l) => l.name === name)?.ref)
const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''

async function settle() {
  b.clock.set(new Date(Date.now() + 10_000)) // más que el silencio de 8 s
  for (let i = 0; i < 3; i++) await dispatchOutbox(b.t.deps)
  await b.t.queue.runAll((n) => n === JOB_NAMES.reply)
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Admin', phone: LINKED, canEdit: true, userId: b.A.userId })
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${b.A.tenantId}, 'Apto 406', 'apartment', 'sale', 400000000, 'Chía', 'Cundinamarca',
      array['/media/a.webp', '/media/b.webp', '/media/c.webp'])
    returning id`
  propId = p?.id ?? ''
  await b.t.admin`insert into public.owners (tenant_id, name, phone)
    values (${b.A.tenantId}, 'Carlos Dueño', '+573101112233')`
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.ai.runs.splice(0)
  b.t.queue.clear()
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
})

describe('fotos y propietario', () => {
  it('ver las fotos numeradas; quitar la 3 y poner la 2 de portada con un solo SÍ', async () => {
    b.copilot.reply = (req) => ({ intent: 'show_photos', property: pRef(req) })
    // Sin números: UN solo mensaje con el total.
    await b.receive(b.mention(b.A, '¿qué fotos tiene el 406?'))
    expect(b.provider.sent.filter((s) => s.kind === 'media')).toHaveLength(0)
    expect(lastSaid()).toContain('tiene 3 fotos')
    // Con número: solo esa.
    await b.receive(b.mention(b.A, 'muéstrame la 2 del 406'))
    const media = b.provider.sent.filter((s) => s.kind === 'media')
    expect(media.map((m) => m.media?.caption)).toEqual(['Foto 2 de 3 · Apto 406'])
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        { action: 'remove_photos', params: { property: pRef(req), positions: [3] } },
        { action: 'set_cover', params: { property: pRef(req), position: 2 } },
      ],
    })
    await b.receive(b.mention(b.A, 'quita la 3 y pon la 2 de portada'))
    expect(lastSaid()).toContain('quitar la(s) número 3')
    expect(lastSaid()).toContain('la foto número 2')
    await b.yes(b.A)
    const [p] = await b.t.admin<{ images: string[] }[]>`
      select images from public.properties where id = ${propId}`
    expect(p?.images).toEqual(['/media/b.webp', '/media/a.webp'])
  })

  it('ordenar las fotos: las nombradas primero y las demás después', async () => {
    await b.t.admin`update public.properties
      set images = array['/media/x.webp', '/media/y.webp', '/media/z.webp'] where id = ${propId}`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'set_cover', params: { property: pRef(req), order: [3, 1] } }],
    })
    await b.receive(b.mention(b.A, 'ordena las fotos del 406: la 3 primero y luego la 1'))
    expect(lastSaid()).toContain('en este orden: 3, 1')
    await b.yes(b.A)
    const [p] = await b.t.admin<{ images: string[] }[]>`
      select images from public.properties where id = ${propId}`
    expect(p?.images).toEqual(['/media/z.webp', '/media/x.webp', '/media/y.webp'])
  })

  it('varios datos + propietario (1 coincidencia) en UNA propuesta y un SÍ', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: { property: pRef(req), changes: { bedrooms: 3, stratum: 4 } },
        },
        { action: 'set_owner', params: { property: pRef(req), owner_name: 'Carlos' } },
      ],
    })
    await b.receive(b.mention(b.A, 'el 406 tiene 3 habitaciones, estrato 4 y es de Carlos'))
    expect(b.copilot.runs[0]?.owners.map((o) => o.name)).toEqual(['Carlos Dueño'])
    expect(lastSaid()).toContain('Habitaciones: 0 → *3*')
    expect(lastSaid()).toContain(': *Carlos Dueño*')
    await b.yes(b.A)
    const [p] = await b.t.admin<{ bedrooms: number; stratum: number; owner: string }[]>`
      select p.bedrooms, p.stratum, o.name as owner from public.properties p
      join public.owners o on o.id = p.owner_id where p.id = ${propId}`
    expect(p).toEqual({ bedrooms: 3, stratum: 4, owner: 'Carlos Dueño' })
  })

  it('propietario: varias coincidencias → lista numerada y se elige con el número', async () => {
    await b.t.admin`insert into public.owners (tenant_id, name, phone)
      values (${b.A.tenantId}, 'María Gómez', '+573101110001'),
             (${b.A.tenantId}, 'María López', '+573101110002')`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'set_owner', params: { property: pRef(req), owner_name: 'María' } }],
    })
    await b.receive(b.mention(b.A, 'el dueño del 406 es María'))
    expect(lastSaid()).toContain('Hay 2 propietarios que coinciden')
    expect(lastSaid()).toMatch(/1\) María Gómez[\s\S]*2\) María López/)
    // Un SÍ antes de elegir no aplica nada.
    await b.yes(b.A)
    expect(lastSaid()).toContain('Primero dime cuál')
    b.copilot.runs.splice(0)
    await b.receive(b.mention(b.A, 'el 2'))
    expect(b.copilot.runs).toHaveLength(0)
    expect(lastSaid()).toContain(': *María López*')
    await b.yes(b.A)
    const [o] = await b.t.admin<{ name: string }[]>`
      select o.name from public.properties p join public.owners o on o.id = p.owner_id
      where p.id = ${propId}`
    expect(o?.name).toBe('María López')
  })

  it('propietario: ninguna coincidencia → pide los datos; con nombre y celular propone crearlo', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'set_owner', params: { property: pRef(req), owner_name: 'Lucía' } }],
    })
    await b.receive(b.mention(b.A, 'el dueño del 406 ahora es Lucía'))
    expect(lastSaid()).toContain('No encontré a Lucía entre tus propietarios. ¿Lo creo?')
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'set_owner',
          params: {
            property: pRef(req),
            owner_name: 'Lucía Nueva',
            new_owner: { name: 'Lucía Nueva', phone: '+57 310 999 8877' },
          },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'sí, créalo: Lucía Nueva, 310 999 8877'))
    expect(lastSaid()).toContain('No encontré a Lucía Nueva entre tus propietarios: lo creo')
    await b.yes(b.A)
    const [o] = await b.t.admin<{ phone: string }[]>`
      select o.phone from public.properties p join public.owners o on o.id = p.owner_id
      where p.id = ${propId}`
    expect(o?.phone).toBe('+573109998877')
  })
})

describe('mensajes, chats y escalaciones', () => {
  it('mensaje mejorado para un cliente: propone enviarlo y sale por la Bandeja', async () => {
    await seedConversation(b.t, b.A.tenantId, {
      name: 'Julián',
      channelId: b.A.channelId,
      text: '¿me mandan el precio?',
      inboundHoursAgo: 1,
    })
    b.copilot.reply = (req) => ({
      intent: 'improve_message',
      lead: lRef(req, 'Julián'),
      text: 'Hola Julián, el Apto 406 está en $400.000.000. ¿Te gustaría visitarlo?',
    })
    await b.receive(b.mention(b.A, 'mejórame esto para Julián: el 406 vale 400 millones'))
    expect(lastSaid()).toContain('Enviarle a *Julián*')
    await b.yes(b.A)
    await settle()
    expect(b.provider.texts()).toContain(
      'Hola Julián, el Apto 406 está en $400.000.000. ¿Te gustaría visitarlo?',
    )
  })

  it('tomar y soltar un chat (persona vinculada a su usuario)', async () => {
    const c = await seedConversation(b.t, b.A.tenantId, {
      name: 'Rosa',
      channelId: b.A.channelId,
      text: 'hola',
    })
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'take_chat', params: { lead: lRef(req, 'Rosa') } }],
    })
    await b.receive(b.mention(b.A, 'tomo el chat de Rosa', { phone: LINKED }))
    await b.yes(b.A, { phone: LINKED })
    const [taken] = await b.t.admin<{ taken_by: string | null; bot_paused: boolean }[]>`
      select taken_by, bot_paused from public.conversations where id = ${c.convId}`
    expect(taken).toEqual({ taken_by: b.A.userId, bot_paused: true })

    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'release_chat', params: { lead: lRef(req, 'Rosa') } }],
    })
    await b.receive(b.mention(b.A, 'suelta el chat de Rosa', { phone: LINKED }))
    await b.yes(b.A, { phone: LINKED })
    const [freed] = await b.t.admin<{ taken_by: string | null; bot_paused: boolean }[]>`
      select taken_by, bot_paused from public.conversations where id = ${c.convId}`
    expect(freed).toEqual({ taken_by: null, bot_paused: false })
  })

  it('asignar una escalación a alguien del equipo', async () => {
    const c = await seedConversation(b.t, b.A.tenantId, { name: 'Iván', channelId: b.A.channelId })
    await b.t
      .admin`insert into public.escalations (tenant_id, lead_id, conversation_id, reason, status)
      values (${b.A.tenantId}, ${c.leadId}, ${c.convId}, 'other', 'open')`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'assign_escalation',
          params: {
            escalation: String(req.escalations.find((e) => e.lead === lRef(req, 'Iván'))?.ref),
            user: String(req.team[0]?.ref),
          },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'asígnale la escalación de Iván al admin', { phone: LINKED }))
    await b.yes(b.A, { phone: LINKED })
    const [esc] = await b.t.admin<{ status: string; assigned_to: string }[]>`
      select status, assigned_to from public.escalations where lead_id = ${c.leadId}`
    expect(esc).toEqual({ status: 'in_progress', assigned_to: b.A.userId })
  })
})
