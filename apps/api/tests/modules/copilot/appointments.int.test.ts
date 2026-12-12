import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { bogota, businessDay, businessDayAfter } from '../../support/agenda-time'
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
 * CITAS desde el copiloto (agendar, mover, cancelar con motivo, confirmar y consultar) con
 * los MISMOS servicios del panel: cada una con SÍ, NO, SÍ de otra persona y «solo consultar»;
 * validación (falta la hora, choque de horario con alternativas) y otra inmobiliaria = no la
 * encuentra (ni con un id crudo).
 */

let b: CopilotBench
let leadA = ''
let leadB = ''
let propId = ''
let apptB = ''
const DAY1 = businessDay(2)
const DAY2 = businessDayAfter(DAY1)

const lRef = (req: CopilotRunRequest, name: string) =>
  String(req.leads.find((l) => l.name === name)?.ref)
const aRef = (req: CopilotRunRequest) =>
  String(req.appointments.find((a) => a.lead === lRef(req, 'Daniel'))?.ref)
const uRef = (req: CopilotRunRequest) => String(req.team[0]?.ref)

async function appts() {
  return b.t.admin<{ id: string; status: string; scheduled_at: Date; notes: string | null }[]>`
    select id, status, scheduled_at, notes from public.appointments
    where tenant_id = ${b.A.tenantId} and lead_id = ${leadA} order by created_at`
}

/** Una cita agendada de Daniel el DAY1 a las 10:00 con el administrador. */
async function seedAppointment() {
  await b.t.admin`delete from public.appointments where tenant_id = ${b.A.tenantId}`
  await b.t.admin`
    insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status, assigned_to)
    values (${b.A.tenantId}, ${leadA}, ${propId}, ${bogota(DAY1, '10:00')}, 'scheduled', ${b.A.userId})`
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: true })
  await addMember(b.A.client, { name: 'Solo mira', phone: READER })
  await addMember(b.A.client, { name: 'Admin', phone: LINKED, canEdit: true, userId: b.A.userId })
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 406', 'apartment', 'sale', 400000000, 'Chía', 'Cundinamarca')
    returning id`
  propId = p?.id ?? ''
  leadA = (await seedConversation(b.t, b.A.tenantId, { name: 'Daniel', channelId: b.A.channelId }))
    .leadId
  leadB = (await seedConversation(b.t, b.B.tenantId, { name: 'Zoe', channelId: b.B.channelId }))
    .leadId
  const [x] = await b.t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, status)
    values (${b.B.tenantId}, ${leadB}, ${bogota(DAY1, '11:00')}, 'scheduled') returning id`
  apptB = x?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
})

describe('agendar (create_appointment)', () => {
  actionMatrix(() => b, {
    ask: 'agéndale a Daniel una visita al 406 el día 2 a las 3 de la tarde',
    reply: (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'create_appointment',
          params: {
            lead: lRef(req, 'Daniel'),
            property: String(req.properties.find((p) => p.title === 'Apto 406')?.ref),
            date: DAY2,
            time: '15:00',
            advisor: uRef(req),
          },
        },
      ],
    }),
    summary: ['Agendar cita de *Daniel*', 'Apto 406', '3:00', 'Queda: Agendada'],
    done: 'Cita agendada: Daniel',
    reset: async () => {
      await b.t.admin`delete from public.appointments where tenant_id = ${b.A.tenantId}`
    },
    untouched: async () => expect(await appts()).toEqual([]),
    applied: async () => {
      const [a] = await appts()
      expect(a?.status).toBe('scheduled')
      expect(a?.scheduled_at.toISOString()).toBe(bogota(DAY2, '15:00').toISOString())
    },
  })

  it('sin hora: la pregunta y no propone', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'create_appointment', params: { lead: lRef(req, 'Daniel'), date: DAY2 } }],
    })
    await b.receive(b.mention(b.A, 'agéndale a Daniel el día 2'))
    expect(said(b)).toContain('¿A qué hora?')
    expect(await lastErrorCode(b)).toBe('validation')
  })

  it('choque de horario: lo dice con los horarios libres (slot_unavailable) y no propone', async () => {
    await seedAppointment()
    const [other] = await b.t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${b.A.tenantId}, '+573002239911', 'Iván')
      returning id`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'create_appointment',
          params: { lead_name: 'Iván', date: DAY1, time: '10:00', advisor: uRef(req) },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'agéndale a Iván a las 10 con el admin'))
    expect(said(b)).toContain('Ese horario ya está ocupado')
    expect(said(b)).toContain('Horarios libres más cercanos')
    expect(await lastErrorCode(b)).toBe('slot_unavailable')
    const rows = await b.t
      .admin`select id from public.appointments where lead_id = ${other?.id ?? ''}`
    expect(rows).toEqual([])
  })

  it('un cliente de otra inmobiliaria no se encuentra', async () => {
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [
        { action: 'create_appointment', params: { lead_name: 'Zoe', date: DAY2, time: '09:00' } },
      ],
    })
    await b.receive(b.mention(b.A, 'agéndale a Zoe'))
    expect(said(b)).toContain('No encontré a Zoe')
    expect(await lastErrorCode(b)).toBe('not_found')
  })
})

describe('mover (reschedule_appointment)', () => {
  actionMatrix(() => b, {
    ask: 'pasa la cita de Daniel al otro día a las 11',
    reply: (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'reschedule_appointment',
          params: { appointment: aRef(req), date: DAY2, time: '11:00' },
        },
      ],
    }),
    summary: ['Mover la cita de *Daniel*', '→ *'],
    done: 'Cita de Daniel movida',
    reset: seedAppointment,
    untouched: async () =>
      expect((await appts())[0]?.scheduled_at.toISOString()).toBe(
        bogota(DAY1, '10:00').toISOString(),
      ),
    applied: async () => {
      const [a] = await appts()
      expect(a?.scheduled_at.toISOString()).toBe(bogota(DAY2, '11:00').toISOString())
      expect(a?.notes).toContain('Reprogramada por el equipo')
    },
  })

  it('por el nombre del cliente (sin referencia) también la encuentra', async () => {
    await seedAppointment()
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [{ action: 'reschedule_appointment', params: { lead_name: 'Daniel', time: '16:00' } }],
    })
    await b.receive(b.mention(b.A, 'muévele la cita a Daniel a las 4'))
    expect(said(b)).toContain('Mover la cita de *Daniel*')
  })
})

describe('cancelar (cancel_appointment)', () => {
  actionMatrix(() => b, {
    ask: 'cancela la cita de Daniel, ya compró en otro lado',
    reply: (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'cancel_appointment',
          params: { appointment: aRef(req), reason: 'Ya compró en otro lado' },
        },
      ],
    }),
    summary: ['Cancelar la cita de *Daniel*', 'Motivo: Ya compró en otro lado'],
    done: 'cancelada',
    reset: seedAppointment,
    untouched: async () => expect((await appts())[0]?.status).toBe('scheduled'),
    applied: async () => {
      const [a] = await appts()
      expect(a?.status).toBe('cancelled')
      expect(a?.notes).toContain('Cancelada: Ya compró en otro lado')
    },
  })

  it('sin motivo: lo pregunta', async () => {
    await seedAppointment()
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'cancel_appointment', params: { appointment: aRef(req) } }],
    })
    await b.receive(b.mention(b.A, 'cancela la cita de Daniel'))
    expect(said(b)).toContain('¿Por qué se cancela?')
  })

  it('un id crudo de otra inmobiliaria se descarta: no la encuentra', async () => {
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [{ action: 'cancel_appointment', params: { appointment_id: apptB, reason: 'x' } }],
    })
    await b.receive(b.mention(b.A, 'cancela esa cita'))
    expect(said(b)).toContain('¿Cuál cita? No la encontré.')
    expect(await lastErrorCode(b)).toBe('not_found')
    const [x] = await b.t.admin<
      { status: string }[]
    >`select status from public.appointments where id = ${apptB}`
    expect(x?.status).toBe('scheduled')
  })
})

describe('confirmar (confirm_appointment)', () => {
  actionMatrix(() => b, {
    ask: 'confirma la cita de Daniel',
    reply: (req) => ({
      intent: 'actions',
      ops: [{ action: 'confirm_appointment', params: { appointment: aRef(req) } }],
    }),
    summary: 'Confirmar la cita de *Daniel*',
    done: 'confirmada',
    reset: seedAppointment,
    untouched: async () => expect((await appts())[0]?.status).toBe('scheduled'),
    applied: async () => expect((await appts())[0]?.status).toBe('confirmed'),
  })

  it('ya confirmada: lo dice con la regla del panel (conflict)', async () => {
    await seedAppointment()
    await b.t.admin`update public.appointments set status = 'confirmed' where lead_id = ${leadA}`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'confirm_appointment', params: { appointment: aRef(req) } }],
    })
    await b.receive(b.mention(b.A, 'confirma la cita de Daniel'))
    expect(said(b)).toContain('No se puede confirmar una cita confirmada')
    expect(await lastErrorCode(b)).toBe('conflict')
  })
})

describe('consultar (list_appointments, sin SÍ)', () => {
  it('las del día, con su referencia; «solo consultar» también; sin las de otra inmobiliaria', async () => {
    await seedAppointment()
    b.copilot.reply = () => ({
      intent: 'query',
      ops: [{ action: 'list_appointments', params: { date: DAY1 } }],
    })
    await b.receive(b.mention(b.A, '¿qué citas hay ese día?', { phone: READER }))
    const caps = b.copilot.runs[0]?.capabilities ?? []
    expect(caps.map((c) => c.name)).toEqual([
      'property_details',
      'list_appointments',
      'lead_details',
      'change_history',
      'list_leads',
      // mensajes de clientes de un periodo (lo de la Bandeja).
      'inbox_activity',
      'stats',
      // qué fotos envía el Empleado IA y ver la configuración (sus permisos del panel).
      'assistant_photos',
      'show_settings',
      // se ofrecen a todos; el permiso PROPIO de la persona se revisa al pedirlas (una línea
      // clara y sin llamar a la IA de imágenes).
      'edit_image',
      'create_image',
      'analyze_image',
      'suggest_image_prompt',
      'image_versions',
      'photo_sheet',
      // video para estados / reels (solo ver propiedades; no usa IA de imágenes).
      'make_video',
    ])
    expect(caps.every((c) => c.mode === 'query')).toBe(true)
    expect(said(b)).toContain('*Daniel*')
    // (P13): sin referencias internas («A1 ·») en lo que lee la persona.
    expect(said(b)).not.toMatch(/\bA\d+ · /)
    expect(said(b)).not.toContain('Zoe')
    const rows = await b.t
      .admin`select id from public.copilot_actions where tenant_id = ${b.A.tenantId}`
    expect(rows).toEqual([])
  })

  it('las de un cliente que no tiene citas: lo dice', async () => {
    await b.t.admin`delete from public.appointments where tenant_id = ${b.A.tenantId}`
    b.copilot.reply = (req) => ({
      intent: 'query',
      ops: [{ action: 'list_appointments', params: { lead: lRef(req, 'Daniel') } }],
    })
    await b.receive(b.mention(b.A, '¿Daniel tiene citas?'))
    expect(said(b)).toContain('No hay citas de Daniel próximas')
  })
})
