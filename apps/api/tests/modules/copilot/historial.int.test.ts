import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { ANA, addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { resetBench } from '../../support/copilot-matrix'
import { cleanupTestData, type IntApp } from '../../support/int-app'
import { addMember as addTeamMember } from '../users/team.test-helper'

/*
 * (punto 6) — consulta del HISTORIAL por WhatsApp (solo lectura, sin SÍ): quién cambió qué,
 * cuándo, por dónde y antes → después. Aislada por inmobiliaria (RLS), con los niveles: «solo
 * consultar» no ve propietarios (Ley 1581); sin acceso a la auditoría del panel, solo lo propio.
 */

let b: CopilotBench
const READER = '+573001110091'
const B_ADMIN = '+573001110093'
let propId = ''
let ownerId = ''

const direct = (phone: string, text: string) => b.msg(b.A, { phone, text, isGroup: false })
const lastTo = (phone: string) => b.said(phone).at(-1) ?? ''
const history =
  (params: Record<string, unknown> = {}) =>
  (req: CopilotRunRequest) => ({
    intent: 'query' as const,
    ops: [
      {
        action: 'change_history',
        params: {
          ...params,
          ...(params.property === 'Apto 101'
            ? { property: String(req.properties.find((p) => p.title === 'Apto 101')?.ref) }
            : {}),
        },
      },
    ],
  })

beforeAll(async () => {
  b = await copilotBench()
  // El dueño, vinculado a su usuario ADMINISTRADOR (ve la auditoría, como en el panel).
  await addMember(b.A.client, { name: 'Dueño', phone: LAURA, canEdit: true, userId: b.A.userId })
  // Otra administradora, con nivel «Solo consultar» en el copiloto.
  const admin2 = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'admin', 'Lectora')
  await addMember(b.A.client, { name: 'Lectora', phone: READER, userId: admin2.id, canEdit: false })
  // Sin usuario vinculado: actúa como asesor (sin auditoría): solo ve lo suyo.
  await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: true })
  await addMember(b.B.client, {
    name: 'Admin B',
    phone: B_ADMIN,
    canEdit: true,
    userId: b.B.userId,
  })
  const created = await b.A.client.post<{ id: string }>('/v1/properties', {
    title: 'Apto 101',
    propertyType: 'apartment',
    operationType: 'sale',
    price: 300000000,
    city: 'Chía',
    state: 'Cundinamarca',
  })
  if (created.status !== 201) throw new Error(JSON.stringify(created.body))
  propId = created.body.data.id
  const patch = await b.A.client.patch(`/v1/properties/${propId}`, { bedrooms: 3 })
  if (patch.status !== 200) throw new Error(JSON.stringify(patch.body))
  const owner = await b.A.client.post<{ id: string }>('/v1/owners', {
    name: 'Carlos Pérez',
    phone: '+573005550001',
  })
  if (owner.status !== 201) throw new Error(JSON.stringify(owner.body))
  ownerId = owner.body.data.id
  await b.A.client.patch(`/v1/owners/${ownerId}`, { name: 'Carlos A. Pérez' })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
})

describe('historial (consulta, solo lectura)', () => {
  it('«¿qué cambios le hicimos al 101?»: fecha, quién, por dónde y antes → después', async () => {
    b.copilot.reply = history({ property: 'Apto 101' })
    await b.receive(direct(LAURA, '¿qué cambios le hicimos al 101 esta semana?'))
    const text = lastTo(LAURA)
    // (P18): «del domingo, 29 de noviembre al sábado, 5 de diciembre», nunca AAAA-MM-DD. Si la
    // semana lleva un solo día es «del lunes, 7 de diciembre».
    expect(text).toMatch(
      /^🕘 Historial del [a-záéíóú]+, \d{1,2} de [a-z]+( al [a-záéíóú]+, \d{1,2} de [a-z]+)? \(hora local\):/,
    )
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(text).toContain('Admin Prueba cambió Apartamento *Apto 101 (PROP-')
    expect(text).toContain('Habitaciones: 0 → 3')
    expect(text).toContain('(en el panel)')
    expect(text).not.toContain('Carlos')
    // Es una consulta: no deja propuesta.
    const [n] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_actions where tenant_id = ${b.A.tenantId}`
    expect(n?.n).toBe(0)
  })

  it('«solo consultar»: ve apartamentos, no propietarios (Ley 1581)', async () => {
    b.copilot.reply = history()
    await b.receive(direct(READER, '¿qué cambios hubo esta semana?'))
    expect(lastTo(READER)).toContain('Apto 101')
    expect(lastTo(READER)).not.toContain('Carlos')
    expect(lastTo(READER)).not.toContain('Propietario')
    // Con nivel de cambios sí aparecen los propietarios.
    b.copilot.reply = history()
    await b.receive(direct(LAURA, '¿qué cambios hubo esta semana?'))
    expect(lastTo(LAURA)).toContain('Propietario *Carlos A. Pérez*')
  })

  it('rango de fechas: fuera del rango no hay nada', async () => {
    b.copilot.reply = history({ date_from: '2020-01-01', date_to: '2020-01-31' })
    await b.receive(direct(LAURA, '¿qué cambios hubo en enero de 2020?'))
    // (P18): fechas como las dice una persona, nunca AAAA-MM-DD.
    expect(lastTo(LAURA)).toBe(
      '🕘 No encontré cambios del miércoles, 1 de enero al viernes, 31 de enero.',
    )
  })

  it('otra inmobiliaria no ve nada de esta', async () => {
    b.copilot.reply = history()
    await b.receive(b.msg(b.B, { phone: B_ADMIN, text: '¿qué cambios hubo?', isGroup: false }))
    const text = b.said(B_ADMIN).at(-1) ?? ''
    expect(text).not.toContain('Apto 101')
    expect(text).not.toContain('Carlos')
    expect(text).toMatch(/^🕘 /)
  })

  it('sin acceso a la auditoría: solo lo propio por WhatsApp (y lo dice)', async () => {
    b.copilot.reply = history({ mine: true })
    await b.receive(direct(ANA, '¿qué hice hoy por WhatsApp?'))
    const text = lastTo(ANA)
    expect(text).not.toContain('Admin Prueba')
    expect(text).toContain('pediste: «¿qué hice hoy por WhatsApp?»')
    expect(text).toContain('Solo veo lo que tú hiciste por aquí')
  })

  it('la IA sabe que el historial es solo de consulta (descripción de la capacidad)', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(direct(LAURA, 'hola'))
    const cap = b.copilot.runs.at(-1)?.capabilities.find((c) => c.name === 'change_history')
    expect(cap?.mode).toBe('query')
    expect(cap?.description).toContain('nunca se modifica ni se borra')
  })
})
