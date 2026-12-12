import { API_ROUTE_POLICIES } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { QUERY_PERMISSIONS } from '../../../src/modules/copilot/actions/registry'
import { ANA, addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { LINKED, resetBench, said } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'
import { phone } from '../inbox/inbox.test-helper'

/*
 * El copiloto respeta el PERIODO que pide la persona en todas sus consultas (clientes
 * nuevos, actividad de mensajes, estadísticas) y una persona del EQUIPO que le escribe a la línea
 * nunca cuenta como cliente (ni en el copiloto ni en el Dashboard del panel: paridad).
 * Reloj fijo: miércoles 10 de marzo de 2027, 3:00 p. m. (Bogotá).
 */

let b: CopilotBench
const NOW = new Date('2027-03-10T15:00:00-05:00')
const at = (iso: string) => new Date(`${iso}-05:00`)
const TEAM_LID = '987654321012345'

/** Cliente con su chat: creado en `created` y con los mensajes dados (rol, instante, texto). */
async function client(
  tenantId: string,
  o: {
    name: string
    created: Date
    msgs: [role: 'user' | 'assistant', at: Date, text: string][]
    phone?: string | null
    lid?: string | null
    spam?: boolean
  },
) {
  const [lead] = await b.t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, whatsapp_lid, name, created_at, spam_at)
    values (${tenantId}, ${o.phone === undefined ? phone() : o.phone}, ${o.lid ?? null}, ${o.name},
      ${o.created}, ${o.spam ? o.created : null})
    returning id`
  const [conv] = await b.t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, status, bot_paused, bot_paused_reason)
    values (${tenantId}, ${lead?.id ?? ''}, 'active', ${o.spam ?? false}, ${o.spam ? 'spam' : null})
    returning id`
  for (const [role, when, text] of o.msgs) {
    await b.t
      .admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
      values (${tenantId}, ${conv?.id ?? ''}, ${role}, ${text}, ${when})`
  }
  return lead?.id ?? ''
}

const query =
  (action: string, params: Record<string, unknown> = {}) =>
  () => ({
    intent: 'query' as const,
    ops: [{ action, params }],
  })

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Admin', phone: LINKED, canEdit: true, userId: b.A.userId })
  await addMember(b.A.client, { name: 'Ana LID', lid: TEAM_LID })
  await addMember(b.B.client, { name: 'Laura B', phone: LAURA, canEdit: true })
  await b.t.admin`update public.users set phone = '+573001234500' where id = ${b.A.userId}`
  const A = b.A.tenantId
  await client(A, {
    name: 'Camila Hoy',
    created: at('2027-03-10T09:00:00'),
    msgs: [['user', at('2027-03-10T09:05:00'), '¿Sigue disponible el 406?']],
  })
  await client(A, {
    name: 'Mateo Hoy',
    created: at('2027-03-10T10:00:00'),
    msgs: [
      ['user', at('2027-03-10T10:00:00'), 'Hola, quiero agendar'],
      ['assistant', at('2027-03-10T10:01:00'), 'Con gusto'],
    ],
  })
  await client(A, {
    name: 'Rosa Ayer',
    created: at('2027-03-09T11:00:00'),
    msgs: [['user', at('2027-03-09T11:00:00'), 'Buenas tardes']],
  })
  await client(A, {
    name: 'Pablo Antiguo',
    created: at('2027-03-01T08:00:00'),
    msgs: [['user', at('2027-03-01T08:00:00'), 'Info del 204']],
  })
  // Del EQUIPO: escribieron a la línea antes de estar en la lista (celular, LID y usuario del panel).
  await client(A, {
    name: 'Laura Equipo',
    phone: LAURA,
    created: at('2027-03-10T08:00:00'),
    msgs: [['user', at('2027-03-10T08:00:00'), 'probando la línea']],
  })
  await client(A, {
    name: 'Ana Equipo',
    phone: null,
    lid: TEAM_LID,
    created: at('2027-03-10T08:10:00'),
    msgs: [['user', at('2027-03-10T08:10:00'), 'prueba con número oculto']],
  })
  await client(A, {
    name: 'Usuario Panel',
    phone: '+573001234500',
    created: at('2027-03-10T08:20:00'),
    msgs: [['user', at('2027-03-10T08:20:00'), 'otra prueba']],
  })
  await client(A, {
    name: 'Spam Promo',
    spam: true,
    created: at('2027-03-10T11:00:00'),
    msgs: [['user', at('2027-03-10T11:00:00'), 'Gana dinero fácil']],
  })
  // Otra inmobiliaria: nunca aparece.
  await client(b.B.tenantId, {
    name: 'Zoe Ajena',
    created: at('2027-03-10T09:30:00'),
    msgs: [['user', at('2027-03-10T09:30:00'), 'hola']],
  })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  b.clock.set(NOW)
})

const TEAM = /Laura Equipo|Ana Equipo|Usuario Panel/

describe('inbox_activity: mensajes de clientes de un periodo', () => {
  it('hoy: cifras, últimas conversaciones con hora y extracto; nada de otros días', async () => {
    b.copilot.reply = query('inbox_activity', { period: 'today' })
    await b.receive(b.mention(b.A, '¿qué mensajes llegaron hoy?'))
    const text = said(b)
    expect(text).toContain('*Mensajes de clientes hoy (miércoles, 10 de marzo)*:')
    expect(text).toContain('• 2 mensajes en 2 conversaciones')
    expect(text).toContain('• Sin respuesta todavía: 1')
    expect(text).toMatch(
      /\*Camila Hoy\* · 9:05 a\. m\. · «¿Sigue disponible el 406\?» · ⏳ sin respuesta/,
    )
    expect(text).toContain('*Mateo Hoy*')
    expect(text).not.toMatch(/Rosa|Pablo|Spam|Zoe/)
    expect(text).not.toMatch(TEAM)
    expect(text).not.toMatch(/\+57\d{10}/)
  })

  it('ayer: solo lo de ayer', async () => {
    b.copilot.reply = query('inbox_activity', { period: 'yesterday' })
    await b.receive(b.mention(b.A, '¿y ayer?'))
    const text = said(b)
    expect(text).toContain('Mensajes de clientes ayer (martes, 9 de marzo)')
    expect(text).toContain('Rosa Ayer')
    expect(text).not.toMatch(/Camila|Mateo|Pablo/)
  })

  it('un día sin mensajes = una línea, sin rellenar con otros días', async () => {
    b.clock.set(new Date('2027-03-20T15:00:00-05:00'))
    b.copilot.reply = query('inbox_activity', { period: 'today' })
    await b.receive(b.mention(b.A, '¿alguien escribió hoy?'))
    expect(said(b)).toBe('Hoy no ha llegado ningún mensaje nuevo de clientes.')
  })

  it('el spam solo si lo piden', async () => {
    b.copilot.reply = query('inbox_activity', { period: 'today', include_spam: true })
    await b.receive(b.mention(b.A, '¿llegó spam hoy?'))
    expect(said(b)).toContain('Spam Promo')
  })

  it('paridad de permisos con la Bandeja del panel; sin usuario activo, negada', async () => {
    expect(QUERY_PERMISSIONS.inbox_activity).toEqual([API_ROUTE_POLICIES['GET /v1/inbox']])
    await b.t.admin`update public.users set is_active = false where id = ${b.A.userId}`
    try {
      b.copilot.reply = query('inbox_activity', { period: 'today' })
      await b.receive(b.mention(b.A, '¿qué mensajes llegaron hoy?', { phone: LINKED }))
      expect(said(b)).not.toContain('Camila')
    } finally {
      await b.t.admin`update public.users set is_active = true where id = ${b.A.userId}`
    }
  })

  it('aislamiento: la otra inmobiliaria solo ve lo suyo', async () => {
    b.copilot.reply = query('inbox_activity', { period: 'today' })
    await b.receive(b.mention(b.B, '¿qué mensajes llegaron hoy?'))
    const text = b.said(b.B.group).at(-1) ?? ''
    expect(text).toContain('Zoe Ajena')
    expect(text).not.toMatch(/Camila|Mateo/)
  })
})

describe('list_leads con periodo', () => {
  it('«clientes nuevos hoy»: el encabezado lo dice y solo los de hoy (sin equipo ni spam)', async () => {
    b.copilot.reply = query('list_leads', { period: 'today' })
    await b.receive(b.mention(b.A, '¿cuántos clientes nuevos hoy?'))
    const text = said(b)
    expect(text).toContain('*Clientes nuevos hoy (miércoles, 10 de marzo)*: 2')
    expect(text).toMatch(/Camila Hoy/)
    expect(text).toMatch(/Mateo Hoy/)
    expect(text).not.toMatch(/Rosa|Pablo|Spam|Zoe/)
    expect(text).not.toMatch(TEAM)
  })

  it('un periodo sin clientes nuevos = una línea', async () => {
    b.copilot.reply = query('list_leads', { from: '2027-02-01', to: '2027-02-02' })
    await b.receive(b.mention(b.A, 'clientes nuevos del 1 al 2 de febrero'))
    expect(said(b)).toBe(
      'No llegaron clientes nuevos del lunes, 1 de febrero al martes, 2 de febrero.',
    )
  })

  it('sin periodo: el resumen de siempre, sin el equipo ni el spam', async () => {
    b.copilot.reply = query('list_leads')
    await b.receive(b.mention(b.A, '¿qué clientes tenemos?'))
    const text = said(b)
    expect(text).toContain('👥 Clientes: 4 —')
    expect(text).not.toMatch(TEAM)
    expect(text).not.toContain('Spam')
  })
})

describe('stats con periodo', () => {
  it('hoy: solo cifras de hoy (nunca las de 30 días)', async () => {
    b.copilot.reply = query('stats', { period: 'today' })
    await b.receive(b.mention(b.A, '¿cómo nos fue hoy?'))
    const text = said(b)
    expect(text).toContain('📊 *Hoy (miércoles, 10 de marzo)*:')
    expect(text).toContain('• Clientes nuevos: 2')
    expect(text).toContain(
      '• Mensajes de clientes: 2 mensajes en 2 conversaciones (1 sin respuesta)',
    )
    expect(text).toContain('no los tengo por día')
    expect(text).not.toContain('30 días')
  })

  it('esta semana (del lunes a hoy) suma el martes y el miércoles', async () => {
    b.copilot.reply = query('stats', { period: 'this_week' })
    await b.receive(b.mention(b.A, '¿cómo nos fue esta semana?'))
    const text = said(b)
    expect(text).toContain('Esta semana (del lunes, 8 de marzo al miércoles, 10 de marzo)')
    expect(text).toContain('• Clientes nuevos: 3')
  })

  it('sin periodo: el resumen del Dashboard, que tampoco cuenta al equipo', async () => {
    b.copilot.reply = query('stats')
    await b.receive(b.mention(b.A, '¿cómo vamos?'))
    expect(said(b)).toContain('👥 Clientes: *4*')
  })
})

describe('red de seguridad: el periodo del texto si la consulta llegó sin él', () => {
  it('«y hoy hoy cuántos llegaron?» con stats sin periodo → cifras de hoy', async () => {
    b.copilot.reply = query('stats')
    await b.receive(b.mention(b.A, 'y hoy hoy cuántos llegaron?'))
    const text = said(b)
    expect(text).toContain('📊 *Hoy (miércoles, 10 de marzo)*:')
    expect(text).not.toContain('últimos 30 días')
  })

  it('«hoy ha llegado algún nuevo mensaje» con list_leads sin periodo → los nuevos de hoy', async () => {
    b.copilot.reply = query('list_leads')
    await b.receive(b.mention(b.A, 'hoy ha llegado algún nuevo mensaje'))
    expect(said(b)).toContain('Clientes nuevos hoy')
    expect(said(b)).not.toMatch(/Rosa|Pablo/)
  })

  it('«¿y ayer?» con inbox_activity sin periodo → ayer', async () => {
    b.copilot.reply = query('inbox_activity')
    await b.receive(b.mention(b.A, '¿y ayer?'))
    expect(said(b)).toContain('Rosa Ayer')
    expect(said(b)).not.toContain('Camila')
  })

  it('si la IA ya mandó el periodo, la red no lo cambia', async () => {
    b.copilot.reply = query('list_leads', { period: 'this_month' })
    await b.receive(b.mention(b.A, 'hoy y este mes cuántos'))
    expect(said(b)).toContain('Clientes nuevos este mes')
  })
})

describe('el equipo nunca cuenta como cliente', () => {
  it('Dashboard del panel (paridad): total, nuevos y recientes sin el equipo', async () => {
    const res = await b.A.client.get<{
      leads: { total: number }
      recentLeads: { name: string | null }[]
    }>('/v1/dashboard/stats')
    expect(res.body.data.leads.total).toBe(4)
    expect(res.body.data.recentLeads.map((l) => l.name).join(' ')).not.toMatch(TEAM)
  })

  it('el contexto que ve la IA no lista al equipo como cliente reciente', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.A, 'hola'))
    const names = (b.copilot.runs[0]?.leads ?? []).map((l) => String(l.name))
    expect(names).toContain('Camila Hoy')
    // El servicio de IA acepta descripciones y parámetros de hasta 600 caracteres.
    const caps = b.copilot.runs[0]?.capabilities ?? []
    expect(caps.map((c) => c.name)).toContain('inbox_activity')
    for (const c of caps) {
      expect(c.description.length, c.name).toBeLessThanOrEqual(600)
      expect(c.params.length, c.name).toBeLessThanOrEqual(600)
    }
    expect(names.join(' ')).not.toMatch(TEAM)
  })

  it('una persona del copiloto que escribe a la línea no crea ni actualiza un lead', async () => {
    await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: false })
    const [before] = await b.t.admin<{ last: Date | null }[]>`
      select last_contact_at as last from public.leads
      where tenant_id = ${b.A.tenantId} and phone = ${LAURA}`
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.msg(b.A, { phone: ANA, isGroup: false, text: 'hola copiloto' }))
    await b.receive(b.msg(b.A, { phone: LAURA, isGroup: false, text: 'hola de nuevo' }))
    await b.receive(b.msg(b.A, { phone: null, lid: TEAM_LID, isGroup: false, text: 'hola' }))
    const rows = await b.t.admin<{ phone: string | null; last: Date | null }[]>`
      select phone, last_contact_at as last from public.leads
      where tenant_id = ${b.A.tenantId} and (phone in (${ANA}, ${LAURA}) or whatsapp_lid = ${TEAM_LID})`
    expect(rows.filter((r) => r.phone === ANA)).toEqual([])
    expect(rows.find((r) => r.phone === LAURA)?.last).toEqual(before?.last ?? null)
    expect(rows).toHaveLength(2)
  })
})
