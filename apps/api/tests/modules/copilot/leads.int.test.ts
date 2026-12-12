import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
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
 * LEADS desde el copiloto (estado, asesor, nota y la ficha con sus notas) con los MISMOS
 * servicios del panel: SÍ, NO, SÍ de otra persona, «solo consultar», validación y otra
 * inmobiliaria = no lo encuentra.
 */

let b: CopilotBench
let leadA = ''
const lRef = (req: CopilotRunRequest, name: string) =>
  String(req.leads.find((l) => l.name === name)?.ref)
const uRef = (req: CopilotRunRequest) => String(req.team[0]?.ref)

async function lead() {
  const [l] = await b.t.admin<{ status: string; assigned_to: string | null }[]>`
    select status, assigned_to from public.leads where id = ${leadA}`
  return l
}
async function notes() {
  return b.t.admin<{ body: string; author_id: string }[]>`
    select body, author_id from public.lead_notes where lead_id = ${leadA}`
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: true })
  await addMember(b.A.client, { name: 'Solo mira', phone: READER })
  await addMember(b.A.client, { name: 'Admin', phone: LINKED, canEdit: true, userId: b.A.userId })
  leadA = (await seedConversation(b.t, b.A.tenantId, { name: 'Daniel', channelId: b.A.channelId }))
    .leadId
  await seedConversation(b.t, b.B.tenantId, { name: 'Zoe', channelId: b.B.channelId })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
})

describe('estado (set_lead_status)', () => {
  actionMatrix(() => b, {
    ask: 'pasa a Daniel a interesado',
    reply: (req) => ({
      intent: 'actions',
      ops: [
        { action: 'set_lead_status', params: { lead: lRef(req, 'Daniel'), status: 'interested' } },
      ],
    }),
    summary: 'Estado de *Daniel*: Nuevo → *Interesado*',
    done: 'Daniel quedó en «Interesado»',
    reset: async () => {
      await b.t.admin`update public.leads set status = 'new' where id = ${leadA}`
    },
    untouched: async () => expect((await lead())?.status).toBe('new'),
    applied: async () => expect((await lead())?.status).toBe('interested'),
  })

  it('estado que no existe: dice cuáles hay (validation)', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'set_lead_status', params: { lead: lRef(req, 'Daniel'), status: 'feliz' } }],
    })
    await b.receive(b.mention(b.A, 'pon a Daniel feliz'))
    expect(said(b)).toContain('¿A qué estado? Puede ser: Nuevo')
    expect(await lastErrorCode(b)).toBe('validation')
  })

  it('un cliente de otra inmobiliaria no se encuentra', async () => {
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [{ action: 'set_lead_status', params: { lead_name: 'Zoe', status: 'won' } }],
    })
    await b.receive(b.mention(b.A, 'Zoe compró'))
    expect(said(b)).toContain('No encontré a Zoe')
    expect(await lastErrorCode(b)).toBe('not_found')
  })
})

describe('asesor (assign_lead)', () => {
  actionMatrix(() => b, {
    ask: 'asígnale Daniel al admin',
    reply: (req) => ({
      intent: 'actions',
      ops: [{ action: 'assign_lead', params: { lead: lRef(req, 'Daniel'), advisor: uRef(req) } }],
    }),
    summary: ['Asesor de *Daniel*: (sin asesor) → *'],
    done: 'Asesor de Daniel',
    reset: async () => {
      await b.t.admin`update public.leads set assigned_to = null where id = ${leadA}`
    },
    untouched: async () => expect((await lead())?.assigned_to).toBeNull(),
    applied: async () => expect((await lead())?.assigned_to).toBe(b.A.userId),
  })

  it('sin decir a quién: lo pregunta', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'assign_lead', params: { lead: lRef(req, 'Daniel') } }],
    })
    await b.receive(b.mention(b.A, 'asígnale un asesor a Daniel'))
    expect(said(b)).toContain('¿A quién del equipo se lo asigno?')
    expect(await lastErrorCode(b)).toBe('validation')
  })
})

describe('nota (add_lead_note, exige usuario vinculado)', () => {
  actionMatrix(() => b, {
    phone: LINKED,
    ask: 'anótale a Daniel que prefiere visitas en la tarde',
    reply: (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'add_lead_note',
          params: { lead: lRef(req, 'Daniel'), text: 'Prefiere visitas en la tarde' },
        },
      ],
    }),
    summary: ['Nota para *Daniel*', '«Prefiere visitas en la tarde»'],
    done: 'Nota guardada en Daniel',
    reset: async () => {
      await b.t.admin`delete from public.lead_notes where lead_id = ${leadA}`
    },
    untouched: async () => expect(await notes()).toEqual([]),
    applied: async () =>
      expect(await notes()).toEqual([
        { body: 'Prefiere visitas en la tarde', author_id: b.A.userId },
      ]),
  })

  it('sin usuario vinculado: no se ofrece y se explica cómo vincularlo', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'add_lead_note', params: { lead: lRef(req, 'Daniel'), text: 'x' } }],
    })
    await b.receive(b.mention(b.A, 'anótale algo a Daniel'))
    expect(b.copilot.runs[0]?.capabilities.map((c) => c.name)).not.toContain('add_lead_note')
    expect(said(b)).toContain('vincular tu WhatsApp a tu usuario del equipo')
    expect(await lastErrorCode(b)).toBe('permission')
  })

  it('nota vacía: la pide', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'add_lead_note', params: { lead: lRef(req, 'Daniel'), text: '  ' } }],
    })
    await b.receive(b.mention(b.A, 'anótale a Daniel', { phone: LINKED }))
    expect(said(b)).toContain('¿Qué nota le dejo?')
  })
})

describe('ficha del cliente (lead_details, sin SÍ)', () => {
  it('estado, asesor y notas; las notas no quedan en la bitácora que lee la IA', async () => {
    await b.t.admin`delete from public.lead_notes where lead_id = ${leadA}`
    await b.t.admin`insert into public.lead_notes (tenant_id, lead_id, author_id, author_name, body)
      values (${b.A.tenantId}, ${leadA}, ${b.A.userId}, 'Admin', 'Tiene mascota grande')`
    b.copilot.reply = (req) => ({
      intent: 'query',
      ops: [{ action: 'lead_details', params: { lead: lRef(req, 'Daniel') } }],
    })
    await b.receive(b.mention(b.A, '¿cómo va Daniel?', { phone: READER }))
    expect(said(b)).toContain('👤 *Daniel*')
    expect(said(b)).toContain('Estado:')
    expect(said(b)).toContain('Tiene mascota grande')
    const [log] = await b.t.admin<{ text: string }[]>`
      select text from public.copilot_messages where tenant_id = ${b.A.tenantId}
        and direction = 'out' order by created_at desc limit 1`
    expect(log?.text).not.toContain('Tiene mascota grande')
    expect(log?.text).toContain('Notas del equipo: 1')
  })

  it('un cliente de otra inmobiliaria: no lo encuentra', async () => {
    b.copilot.reply = () => ({
      intent: 'query',
      ops: [{ action: 'lead_details', params: { lead_name: 'Zoe' } }],
    })
    await b.receive(b.mention(b.A, '¿cómo va Zoe?'))
    expect(said(b)).toContain('No encontré a Zoe')
    expect(await lastErrorCode(b)).toBe('not_found')
  })
})
