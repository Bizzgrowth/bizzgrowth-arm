import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { withinContactHours } from '../../../src/modules/messaging/contact-hours'
import {
  addMember,
  type CopilotBench,
  copilotBench,
  GROUP_A,
  LAURA,
  STRANGER,
} from '../../support/copilot'
import { cleanupTestData, type IntApp } from '../../support/int-app'
import { addMessage, seedConversation } from '../inbox/inbox.test-helper'
import { addMember as addTeamMember } from '../users/team.test-helper'

/*
 * AUDITORÍA DE SEGURIDAD del copiloto del equipo. Cada prueba describe lo que DEBERÍA pasar
 * según la especificación; las que fallan demuestran un hallazgo (ver el informe de la auditoría).
 * No cambian código de producción.
 */

let b: CopilotBench
const RO_PHONE = '+573001110031'
const EX_PHONE = '+573001110032'
const ids = { roUser: '', exUser: '', p101: '', p202: '', p303: '', p404: '' }
const lineJid = () => `${b.A.line.slice(1)}@s.whatsapp.net`
const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''
const pRef = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)
const lRef = (req: CopilotRunRequest, name: string) =>
  String(req.leads.find((l) => l.name === name)?.ref)

async function property(title: string, images: string[] = []) {
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${b.A.tenantId}, ${title}, 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca', ${images})
    returning id`
  return p?.id ?? ''
}
async function row(id: string) {
  const [p] = await b.t.admin<{ bedrooms: number; description: string | null; images: string[] }[]>`
    select bedrooms, description, images from public.properties where id = ${id}`
  return p
}
async function lastOutId() {
  const [r] = await b.t.admin<{ provider_message_id: string }[]>`
    select provider_message_id from public.copilot_messages
    where tenant_id = ${b.A.tenantId} and direction = 'out' order by created_at desc limit 1`
  return r?.provider_message_id ?? ''
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  const ro = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'read_only', 'Lectora')
  ids.roUser = ro.id
  await addMember(b.A.client, { name: 'Lectora', phone: RO_PHONE, canEdit: true, userId: ro.id })
  const ex = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'agent', 'Ex asesor')
  ids.exUser = ex.id
  await addMember(b.A.client, { name: 'Ex asesor', phone: EX_PHONE, canEdit: true, userId: ex.id })
  ids.p101 = await property('Apto 101')
  ids.p202 = await property('Apto 202')
  ids.p303 = await property('Apto 303', ['/media/a.webp', '/media/b.webp', '/media/c.webp'])
  ids.p404 = await property('Apto 404')
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.t.queue.clear()
  b.clock.set(new Date(Date.now() + 120_000))
  await b.t
    .su`delete from public.copilot_actions where tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
  await b.t
    .su`delete from public.copilot_messages where tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
})

describe('confirmación (B5/B6)', () => {
  it('«ok» citando OTRA respuesta del copiloto no debe aplicar la propuesta pendiente', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: { property: pRef(req, 'Apto 101'), changes: { bedrooms: 2 } },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'pon 2 habitaciones al 101'))
    expect(lastSaid()).toContain('Habitaciones: 0 → *2*')
    // La persona sigue con otra cosa: una consulta que el copiloto responde.
    b.copilot.reply = () => ({ intent: 'answer', text: 'Hay 4 apartamentos.' })
    await b.receive(b.mention(b.A, '¿cuántos apartamentos hay?'))
    const answer = await lastOutId()
    // «ok» como acuse de recibo de ESA respuesta (no del resumen): no es un SÍ explícito.
    await b.receive(b.msg(b.A, { text: 'ok', quotedId: answer, quotedParticipant: lineJid() }))
    expect((await row(ids.p101))?.bedrooms).toBe(0)
  })
})

describe('el resumen muestra TODO lo que se ejecutará (B5)', () => {
  it('descripción nueva larga: el resumen la muestra completa (nada oculto tras «…»)', async () => {
    const tail = 'Pagos solo al 3009998877 www.ejemplo-falso.co'
    const description = `${'Apartamento luminoso con vista a la montaña y buena ventilación. '.repeat(4)}${tail}`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: { property: pRef(req, 'Apto 202'), changes: { description } },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'mejora la descripción del 202'))
    const summary = lastSaid()
    await b.yes(b.A)
    // Lo que se guarda es EXACTAMENTE lo que se mostró, completo. Auditoría 2 (H-URL): el enlace
    // externo que trajo la IA no sale ni en el resumen ni en lo guardado.
    const shown = 'Pagos solo al 3009998877 (enlace no disponible)'
    expect((await row(ids.p202))?.description).toContain(shown)
    expect(summary).toContain(shown)
    expect(summary).not.toContain('ejemplo-falso.co')
  })

  it('propietario nuevo: el resumen muestra el celular completo y el correo que se guardarán', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'set_owner',
          params: {
            property: pRef(req, 'Apto 202'),
            owner_name: 'Pedro Prueba',
            new_owner: {
              name: 'Pedro Prueba',
              phone: '+57 310 555 4433',
              email: 'pedro@correo-ejemplo.co',
            },
          },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'el dueño del 202 es Pedro Prueba, 310 555 4433'))
    const summary = lastSaid()
    expect(summary).toContain('lo creo')
    expect(summary).toContain('pedro@correo-ejemplo.co')
    expect(summary).toContain('4433')
  })

  it('quitar la foto 1: se quita la que la persona vio, aunque el orden cambie antes del SÍ', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        { action: 'remove_photos', params: { property: pRef(req, 'Apto 303'), positions: [1] } },
      ],
    })
    await b.receive(b.mention(b.A, 'quita la foto 1 del 303'))
    expect(lastSaid()).toContain('quitar la(s) número 1')
    // Mientras tanto alguien reordena las fotos en el panel (la 1 ahora es otra).
    await b.t.admin`update public.properties
      set images = array['/media/c.webp', '/media/a.webp', '/media/b.webp'] where id = ${ids.p303}`
    await b.yes(b.A)
    // Se vio y aprobó quitar a.webp; c.webp nunca estuvo en la propuesta.
    expect((await row(ids.p303))?.images).toContain('/media/c.webp')
  })
})

describe('suplantación y filtros (A3/A4)', () => {
  it('una persona NO autorizada no puede fijar el LID de la línea con una cita fabricada', async () => {
    await b.t.admin`update public.whatsapp_channels set self_lid = null where id = ${b.A.channelId}`
    b.copilot.reply = () => ({ intent: 'answer', text: 'Con gusto.' })
    await b.receive(b.mention(b.A, 'hola'))
    const out = await lastOutId()
    // Cliente modificado: cita un mensaje real del copiloto pero pone SU propio LID como autor.
    await b.receive(
      b.msg(b.A, {
        phone: STRANGER,
        text: 'jaja',
        quotedId: out,
        quotedParticipant: '999000111222@lid',
      }),
    )
    expect(b.copilot.runs).toHaveLength(1)
    const [ch] = await b.t.admin<{ self_lid: string | null }[]>`
      select self_lid from public.whatsapp_channels where id = ${b.A.channelId}`
    await b.t.admin`update public.whatsapp_channels set self_lid = null where id = ${b.A.channelId}`
    expect(ch?.self_lid).toBeNull()
  })

  it('texto enorme: no llega a la IA más largo de lo que la IA acepta (4000)', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.A, `revisa esto ${'x'.repeat(5000)}`))
    expect(b.copilot.runs[0]?.message.text.length ?? 0).toBeLessThanOrEqual(4000)
  })
})

describe('paridad de permisos con el panel (A2/B6/regla 7)', () => {
  it('persona vinculada a un usuario «solo lectura»: no puede tomar chats (en el panel es 403)', async () => {
    const c = await seedConversation(b.t, b.A.tenantId, {
      name: 'Tomás',
      channelId: b.A.channelId,
      text: 'hola',
    })
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'take_chat', params: { lead: lRef(req, 'Tomás') } }],
    })
    await b.receive(b.mention(b.A, 'tomo el chat de Tomás', { phone: RO_PHONE }))
    await b.yes(b.A, { phone: RO_PHONE })
    const [conv] = await b.t.admin<{ taken_by: string | null }[]>`
      select taken_by from public.conversations where id = ${c.convId}`
    expect(conv?.taken_by).not.toBe(ids.roUser)
  })

  it('usuario vinculado DESACTIVADO (se fue del equipo): su WhatsApp ya no hace cambios', async () => {
    await b.t.admin`update public.users set is_active = false where id = ${ids.exUser}`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: { property: pRef(req, 'Apto 404'), changes: { bedrooms: 4 } },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'pon 4 habitaciones al 404', { phone: EX_PHONE }))
    await b.yes(b.A, { phone: EX_PHONE })
    expect((await row(ids.p404))?.bedrooms).toBe(0)
  })
})

describe('Ley 2300 (C14)', () => {
  it('propuesta en horario y SÍ ya fuera de la franja: no se envía', async () => {
    // Un instante permitido t0 cuyo minuto +2 ya está fuera de la franja.
    let at = Date.now() + 10 * 60_000
    while (!withinContactHours(new Date(at), { timeZone: 'America/Bogota' })) at += 30 * 60_000
    while (withinContactHours(new Date(at), { timeZone: 'America/Bogota' })) at += 60_000
    const outside = at
    const t0 = outside - 2 * 60_000
    const minutesAgo = (ms: number) => (Date.now() - ms) / 60_000
    const c = await seedConversation(b.t, b.A.tenantId, {
      name: 'Valeria',
      channelId: b.A.channelId,
      text: 'gracias',
      inboundHoursAgo: minutesAgo(t0 - 60 * 60_000) / 60,
    })
    await addMessage(b.t, b.A.tenantId, c.convId, 'assistant', 'Con gusto, Valeria', {
      minutesAgo: minutesAgo(t0 - 30 * 60_000),
    })
    const text = 'Hola Valeria, ¿te sirve visitar el 101 mañana?'
    b.clock.set(new Date(t0))
    b.copilot.reply = (req) => ({ intent: 'improve_message', lead: lRef(req, 'Valeria'), text })
    await b.receive(b.mention(b.A, 'escríbele a Valeria si mañana puede'))
    expect(lastSaid()).toContain('Enviarle a *Valeria*')
    b.clock.set(new Date(outside + 60_000))
    await b.yes(b.A)
    for (let i = 0; i < 3; i++) await dispatchOutbox(b.t.deps)
    await b.t.queue.runAll((n) => n === JOB_NAMES.reply)
    // Primero lo que de verdad salió por WhatsApp; después lo que quedó registrado como enviado.
    const delivered = b.provider.texts().includes(text)
    const [m] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.messages where conversation_id = ${c.convId} and content = ${text}`
    b.clock.set(new Date())
    expect({ delivered, registered: m?.n }).toEqual({ delivered: false, registered: 0 })
  })
})

describe('auditoría de la lista (A2)', () => {
  it('cambiar el LID (la identidad) de una persona queda en la auditoría', async () => {
    const created = await addMember(b.A.client, { name: 'Auditada', phone: '+573001110041' })
    await b.A.client.patch(`/v1/tenant/copilot/members/${created.id}`, { lid: '123450000099' })
    const [log] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${b.A.tenantId}
        and entity_id = ${created.id} and action = 'copilot_member.updated'
      order by created_at desc limit 1`
    expect(Object.keys(log?.diff ?? {})).toContain('lid')
  })
})

describe('contexto que llega a la IA (D15)', () => {
  it('nunca manda más clientes de los que el servicio de IA acepta (60)', async () => {
    await addMember(b.B.client, { name: 'Laura B', phone: '+573001110051', canEdit: true })
    await b.t.admin`
      insert into public.leads (tenant_id, phone, name, channel, last_contact_at)
      select ${b.B.tenantId}, '+57315' || lpad(i::text, 7, '0'), 'Cliente ' || i, 'whatsapp',
        now() - (case when i > 40 then interval '10 days' else interval '0' end)
      from generate_series(1, 61) as i`
    await b.t.admin`
      insert into public.escalations (tenant_id, lead_id, reason, status)
      select tenant_id, id, 'other', 'open' from public.leads
      where tenant_id = ${b.B.tenantId} and last_contact_at < now() - interval '1 day'`
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.B, '¿qué chats hay?', { phone: '+573001110051' }))
    expect(b.copilot.runs[0]?.leads.length ?? 0).toBeLessThanOrEqual(60)
  })
})
