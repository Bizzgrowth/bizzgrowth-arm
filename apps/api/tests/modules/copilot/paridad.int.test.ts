import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { withinContactHours } from '../../../src/modules/messaging/contact-hours'
import { ANA, addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import {
  actionMatrix,
  LINKED,
  lastErrorCode,
  READER,
  resetBench,
  said,
} from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'

/*
 * PARIDAD panel ↔ WhatsApp (regla X1) y fallos de la campaña cerrar citas que ya
 * pasaron (realizada / no asistió), encender la IA sin responder, registrar un cliente, datos clave
 * de un apartamento como consulta (B26), la red del servidor contra un cambio sobre un apartamento
 * que nadie nombró (B12), la corrección que deja todo igual (B11), «solo consultar» (B19) y el
 * mensaje fuera de la franja de la Ley 2300 (B22). Cada acción nueva con la matriz común (SÍ, NO,
 * SÍ ajeno, «solo consultar»).
 */

let b: CopilotBench
let leadA = ''
let convA = ''
let p406 = ''
let p305 = ''

const lRef = (req: CopilotRunRequest, name: string) =>
  String(req.leads.find((l) => l.name === name)?.ref)
const pRef = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)

async function apptStatus() {
  const [a] = await b.t.admin<{ status: string; notes: string | null }[]>`
    select status, notes from public.appointments where tenant_id = ${b.A.tenantId}`
  return a
}

/** Una cita de Daniel que fue hace 2 horas (agendada, sin cerrar). */
async function pastAppointment() {
  await b.t.admin`delete from public.appointments where tenant_id = ${b.A.tenantId}`
  await b.t.admin`
    insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status, assigned_to)
    values (${b.A.tenantId}, ${leadA}, ${p406}, ${new Date(Date.now() - 2 * 3_600_000)},
      'scheduled', ${b.A.userId})`
}

async function price(id: string) {
  const [r] = await b.t.admin<
    { price: string }[]
  >`select price from public.properties where id = ${id}`
  return Number(r?.price)
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: true })
  await addMember(b.A.client, { name: 'Solo mira', phone: READER })
  await addMember(b.A.client, { name: 'Admin', phone: LINKED, canEdit: true, userId: b.A.userId })
  const ids: string[] = []
  for (const [title, beds] of [
    ['Apartamento 406 Reserva del Molino', 3],
    ['Apartamento 305 Reserva del Molino', 3],
  ] as const) {
    const [p] = await b.t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city,
        state, bedrooms, status)
      values (${b.A.tenantId}, ${title}, 'apartment', 'sale', 425000000, 'Chía', 'Cundinamarca',
        ${beds}, 'active') returning id`
    ids.push(p?.id ?? '')
  }
  ;[p406, p305] = ids as [string, string]
  const c = await seedConversation(b.t, b.A.tenantId, { name: 'Daniel', channelId: b.A.channelId })
  leadA = c.leadId
  convA = c.convId
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
})

describe('citas que ya pasaron: realizada (complete_appointment)', () => {
  actionMatrix(() => b, {
    ask: 'la visita de Daniel ya se hizo, le gustó',
    reply: (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'complete_appointment',
          params: { lead: lRef(req, 'Daniel'), notes: 'le gustó' },
        },
      ],
    }),
    summary: ['Marcar como *realizada* la cita de *Daniel*', 'Nota: «le gustó»'],
    done: 'realizada',
    reset: pastAppointment,
    untouched: async () => expect((await apptStatus())?.status).toBe('scheduled'),
    applied: async () => {
      const a = await apptStatus()
      expect(a?.status).toBe('completed')
      expect(a?.notes).toContain('le gustó')
    },
  })
})

describe('citas que ya pasaron: no asistió (no_show_appointment)', () => {
  actionMatrix(() => b, {
    ask: 'Daniel no llegó a la visita',
    reply: (req) => ({
      intent: 'actions',
      ops: [{ action: 'no_show_appointment', params: { lead: lRef(req, 'Daniel') } }],
    }),
    summary: '*Daniel* *no asistió*',
    done: 'no asistió',
    reset: pastAppointment,
    untouched: async () => expect((await apptStatus())?.status).toBe('scheduled'),
    applied: async () => expect((await apptStatus())?.status).toBe('no_show'),
  })

  it('una cita que todavía no pasa no se marca «no asistió»', async () => {
    await b.t.admin`delete from public.appointments where tenant_id = ${b.A.tenantId}`
    await b.t.admin`
      insert into public.appointments (tenant_id, lead_id, scheduled_at, status)
      values (${b.A.tenantId}, ${leadA}, ${new Date(Date.now() + 3_600_000)}, 'scheduled')`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'no_show_appointment', params: { lead: lRef(req, 'Daniel') } }],
    })
    await b.receive(b.mention(b.A, 'Daniel no vino'))
    expect(said(b)).toContain('todavía no ha pasado')
    expect(await lastErrorCode(b)).toBe('conflict')
  })
})

describe('encender la IA en un chat sin responder (resume_bot)', () => {
  actionMatrix(() => b, {
    ask: 'vuelve a atender a Daniel',
    // por NOMBRE (no hace falta que esté entre los chats recientes del contexto).
    reply: () => ({
      intent: 'actions',
      ops: [{ action: 'resume_bot', params: { lead_name: 'Daniel' } }],
    }),
    summary: 'Encender (reanudar) el Empleado IA en el chat de *Daniel*',
    done: 'Empleado IA encendido en el chat de Daniel',
    reset: async () => {
      await b.t
        .admin`update public.conversations set bot_paused = true, bot_paused_reason = 'manual'
        where id = ${convA}`
    },
    untouched: async () => {
      const [c] = await b.t.admin<{ bot_paused: boolean }[]>`
        select bot_paused from public.conversations where id = ${convA}`
      expect(c?.bot_paused).toBe(true)
    },
    applied: async () => {
      const [c] = await b.t.admin<{ bot_paused: boolean }[]>`
        select bot_paused from public.conversations where id = ${convA}`
      expect(c?.bot_paused).toBe(false)
    },
  })

  it('si ya está encendida lo dice y no propone nada', async () => {
    await b.t.admin`update public.conversations set bot_paused = false where id = ${convA}`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'resume_bot', params: { lead: lRef(req, 'Daniel') } }],
    })
    await b.receive(b.mention(b.A, 'enciende la IA con Daniel'))
    expect(said(b)).toContain('ya está encendido en el chat de *Daniel*')
    expect(await lastErrorCode(b)).toBe('conflict')
  })
})

describe('registrar un cliente (create_lead)', () => {
  const phone = '+573005550199'
  const rows = () =>
    b.t.admin<{ name: string; status: string }[]>`
      select name, status from public.leads where tenant_id = ${b.A.tenantId} and phone = ${phone}`
  actionMatrix(() => b, {
    phone: LINKED,
    ask: 'registra a Pedro Gómez, 300 555 0199, interesado en el 406',
    reply: () => ({
      intent: 'actions',
      ops: [
        {
          action: 'create_lead',
          params: { name: 'Pedro Gómez', phone: '300 555 0199', status: 'interesado' },
        },
      ],
    }),
    summary: ['Registrar cliente: *Pedro Gómez*', 'Estado: Interesado', 'Ley 1581'],
    done: 'Cliente registrado: Pedro Gómez',
    reset: async () => {
      await b.t
        .admin`delete from public.leads where tenant_id = ${b.A.tenantId} and phone = ${phone}`
    },
    untouched: async () => expect(await rows()).toEqual([]),
    applied: async () =>
      expect(await rows()).toEqual([{ name: 'Pedro Gómez', status: 'interested' }]),
  })

  it('un celular que ya es de un cliente no crea otro; sin usuario vinculado no se puede', async () => {
    const [d] = await b.t.admin<
      { phone: string }[]
    >`select phone from public.leads where id = ${leadA}`
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [{ action: 'create_lead', params: { name: 'Otro', phone: d?.phone } }],
    })
    await b.receive(b.mention(b.A, 'registra a Otro', { phone: LINKED }))
    expect(said(b)).toContain('ya es de *Daniel*')
    await b.receive(b.mention(b.A, 'registra a Otro'))
    expect(said(b)).toContain('vincular tu WhatsApp a tu usuario')
  })
})

describe('B26: datos clave de un apartamento como consulta (property_details)', () => {
  it('precio + citas en un mensaje: las dos respuestas; «solo consultar» también', async () => {
    b.copilot.reply = (req) => ({
      intent: 'query',
      ops: [
        {
          action: 'property_details',
          params: { property: pRef(req, 'Apartamento 406 Reserva del Molino') },
        },
        { action: 'list_appointments', params: { period: 'this_week' } },
      ],
    })
    await b.receive(b.mention(b.A, 'cuanto ta el 406 y q citas hay', { phone: READER }))
    const text = said(b)
    expect(text).toContain('*Apartamento 406 Reserva del Molino*')
    expect(text).toContain('$425.000.000')
    expect(text).toMatch(/Citas|cita/)
  })
})

describe('B12: red del servidor contra un apartamento que nadie nombró', () => {
  it('«al de 3 habitaciones» (hay dos) → pregunta cuál con números; el número arma el resumen', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: {
            property: pRef(req, 'Apartamento 406 Reserva del Molino'),
            changes: { price: 400000000 },
          },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'cámbiale el precio al de 3 habitaciones a 400 millones'))
    expect(said(b)).toContain('¿A cuál apartamento?')
    expect(said(b)).toMatch(/1\) Apartamento \d{3} Reserva del Molino/)
    expect(said(b)).toMatch(/2\) Apartamento \d{3} Reserva del Molino/)
    const second = said(b).includes('2) Apartamento 305') ? p305 : p406
    await b.receive(b.mention(b.A, '2'))
    expect(said(b)).toContain('$400.000.000')
    await b.yes(b.A)
    expect(await price(second)).toBe(400000000)
    await b.t
      .admin`update public.properties set price = 425000000 where tenant_id = ${b.A.tenantId}`
  })

  it('si lo nombra («el 4o6», con error de digitación) propone directo', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: {
            property: pRef(req, 'Apartamento 406 Reserva del Molino'),
            changes: { price: 410000000 },
          },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'súbele al 4o6 a 410 millones'))
    expect(said(b)).toContain('Apartamento 406 Reserva del Molino')
    expect(said(b)).toContain('→ *$410.000.000*')
  })

  it('«el del molino» (dos lo comparten) no basta: pregunta cuál', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: {
            property: pRef(req, 'Apartamento 305 Reserva del Molino'),
            changes: { price: 410000000 },
          },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'el del molino ponlo en 410'))
    expect(said(b)).toContain('¿A cuál apartamento?')
  })
})

describe('B11: la corrección deja el valor igual al actual', () => {
  it('descarta la propuesta anterior y lo dice con el valor actual', async () => {
    const reply = (n: number) => (req: CopilotRunRequest) => ({
      intent: 'actions' as const,
      ops: [
        {
          action: 'edit_property',
          params: {
            property: pRef(req, 'Apartamento 406 Reserva del Molino'),
            changes: { price: n },
          },
        },
      ],
    })
    b.copilot.reply = reply(399000000)
    await b.receive(b.mention(b.A, 'cambia el precio del 406 a 399 millones'))
    b.copilot.reply = reply(425000000)
    await b.receive(b.mention(b.A, 'no perdón, 425'))
    expect(said(b)).toContain('ya tiene esos datos (Precio: $425.000.000)')
    expect(said(b)).toContain('Descarté la propuesta anterior')
    await b.yes(b.A)
    expect(said(b)).toContain('No tengo nada pendiente')
    expect(await price(p406)).toBe(425000000)
  })
})

describe('B19 y B22', () => {
  it('«solo consultar»: la negativa dice que es por su nivel', async () => {
    b.copilot.reply = () => ({ intent: 'platform_only', text: 'Eso se cambia en la plataforma.' })
    await b.receive(b.mention(b.A, 'cambia el precio del 406', { phone: READER }))
    expect(said(b)).toContain('Tu nivel es «Solo consultar»')
  })

  it('fuera de la franja (primer mensaje): muestra el mensaje listo y desde cuándo', async () => {
    const [l] = await b.t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${b.A.tenantId}, '+573005550177', 'Laura')
      returning id`
    let at = Date.now() + 5 * 60_000
    while (withinContactHours(new Date(at), { timeZone: 'America/Bogota' })) at += 15 * 60_000
    b.clock.set(new Date(at))
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [
        {
          action: 'send_message',
          params: { lead_name: 'Laura', text: 'Tu visita sigue en pie; trae la cédula.' },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'dile a Laura que lleve la cédula', { phone: LINKED }))
    expect(said(b)).toContain('«Tu visita sigue en pie; trae la cédula.»')
    expect(said(b)).toMatch(/Pídemelo desde el .+ y se lo envío/)
    expect(await lastErrorCode(b)).toBe('contact_hours')
    b.clock.set(new Date())
    await b.t.admin`delete from public.leads where id = ${l?.id ?? ''}`
  })
})
