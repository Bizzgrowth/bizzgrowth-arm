import { COPILOT_ACTION_KINDS } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { copilotMembers } from '../../../src/db/schema'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { executePropertyOps } from '../../../src/modules/copilot/actions/property-exec'
import type { ActionCtx } from '../../../src/modules/copilot/actions/types'
import { COPILOT_DAILY_LIMITS, COPILOT_MAX_PHOTOS } from '../../../src/modules/copilot/daily-cap'
import { copilotScope } from '../../../src/modules/copilot/scope'
import { addMember, type CopilotBench, copilotBench, GROUP_A, LAURA } from '../../support/copilot'
import { lastErrorCode, resetBench, said } from '../../support/copilot-matrix'
import { cleanupTestData, type IntApp } from '../../support/int-app'
import { addMember as addTeamMember } from '../users/team.test-helper'

/*
 * Auditoría del copiloto, lo que no cubre auditoria-copiloto.int.test.ts:
 *   A1 — usuario vinculado «solo lectura»: solo consultas (paridad con el panel);
 *   A2 — «ok», «listo», «dale» no confirman; en un grupo el SÍ suelto pide citar el resumen; en un
 *        chat directo vale el SÍ suelto solo si lo último del copiloto fue el resumen;
 *   M6 — tope de pedidos en 24 h por persona (sin IA, código `daily_limit`);
 *   B1 — texto muy largo y demasiadas fotos: mensaje claro con `validation`, sin IA;
 *   M7 — crear una publicación pasa por el mismo control de plan/suscripción del panel.
 */

let b: CopilotBench
let member = ''
const RO_PHONE = '+573001110061'
const DIRECT = '+573001110062'
const lastSaid = () => said(b)
const pRef = (req: CopilotRunRequest) =>
  String(req.properties.find((p) => p.title === 'Apto 909')?.ref)
const editOp = (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [{ action: 'edit_property', params: { property: pRef(req), changes: { bedrooms: 2 } } }],
})
async function bedrooms() {
  const [p] = await b.t.admin<{ bedrooms: number }[]>`
    select bedrooms from public.properties where tenant_id = ${b.A.tenantId} and title = 'Apto 909'`
  return p?.bedrooms
}

beforeAll(async () => {
  b = await copilotBench()
  member = (await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })).id
  const ro = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'read_only', 'Lectora')
  await addMember(b.A.client, { name: 'Lectora', phone: RO_PHONE, canEdit: true, userId: ro.id })
  await addMember(b.A.client, { name: 'Directa', phone: DIRECT, canEdit: true })
  // Su celular también es un destino del copiloto (chat directo).
  await b.A.client.post('/v1/tenant/ai-alerts/targets', {
    kind: 'whatsapp',
    value: DIRECT,
    label: 'Directa',
    topics: ['copilot'],
  })
  await b.t.admin`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 909', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca')`
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  await b.t.admin`update public.properties set bedrooms = 0 where tenant_id = ${b.A.tenantId}`
})

describe('A1: permisos del usuario vinculado', () => {
  it('vinculada a «solo lectura»: la IA solo recibe consultas', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'hola' })
    await b.receive(b.mention(b.A, 'hola', { phone: RO_PHONE }))
    const caps = b.copilot.runs[0]?.capabilities ?? []
    expect(caps.length).toBeGreaterThan(0)
    expect(caps.every((c) => c.mode === 'query')).toBe(true)
    expect(caps.some((c) => (COPILOT_ACTION_KINDS as readonly string[]).includes(c.name))).toBe(
      false,
    )
  })

  it('vinculada a «solo lectura»: un cambio se rechaza con el motivo (permission)', async () => {
    b.copilot.reply = editOp
    await b.receive(b.mention(b.A, 'pon 2 habitaciones al 909', { phone: RO_PHONE }))
    expect(lastSaid()).toContain('(solo lectura) no tiene permiso para eso')
    expect(await lastErrorCode(b)).toBe('permission')
  })
})

describe('A2: el SÍ va ligado al resumen', () => {
  it('«ok», «listo» o «dale» no confirman (van a la IA como cualquier mensaje)', async () => {
    b.copilot.reply = editOp
    await b.receive(b.mention(b.A, 'pon 2 habitaciones al 909'))
    b.copilot.reply = () => ({ intent: 'answer', text: 'Entendido.' })
    for (const t of ['ok', 'listo', 'dale', 'correcto']) await b.receive(b.mention(b.A, t))
    expect(await bedrooms()).toBe(0)
  })

  it('en el grupo, un SÍ suelto pide citar el resumen y no aplica nada', async () => {
    b.copilot.reply = editOp
    await b.receive(b.mention(b.A, 'pon 2 habitaciones al 909'))
    await b.receive(b.mention(b.A, 'sí'))
    expect(lastSaid()).toContain('responde *SÍ* citando el resumen')
    expect(await bedrooms()).toBe(0)
    await b.yes(b.A)
    expect(await bedrooms()).toBe(2)
  })

  it('chat directo: SÍ suelto vale si lo último fue el resumen; si hubo otra respuesta, no', async () => {
    const direct = (text: string) => b.msg(b.A, { phone: DIRECT, text, isGroup: false })
    b.copilot.reply = editOp
    await b.receive(direct('pon 2 habitaciones al 909'))
    b.copilot.reply = () => ({ intent: 'answer', text: 'Hay 1 apartamento.' })
    await b.receive(direct('¿cuántos apartamentos hay?'))
    await b.receive(direct('sí'))
    expect(b.said(DIRECT).at(-1)).toContain('citando el resumen')
    expect(await bedrooms()).toBe(0)
    // Un minuto después pide de nuevo: lo último del copiloto es el resumen.
    b.clock.advance(60_000)
    b.copilot.reply = editOp
    await b.receive(direct('pon 2 habitaciones al 909'))
    await b.receive(direct('Sí!'))
    expect(await bedrooms()).toBe(2)
  })
})

describe('M6 y B1: topes antes de la IA', () => {
  it('tope de pedidos en 24 h por persona: lo dice, sin IA (daily_limit)', async () => {
    await b.t.admin`
      insert into public.copilot_messages (tenant_id, chat, member_id, direction, text, status, created_at)
      select ${b.A.tenantId}, ${GROUP_A}, ${member}, 'in', 'x', 'handled', now() - interval '1 hour'
      from generate_series(1, ${COPILOT_DAILY_LIMITS.member})`
    await b.receive(b.mention(b.A, '¿cuántos apartamentos hay?'))
    expect(b.copilot.runs).toHaveLength(0)
    expect(lastSaid()).toContain('tope de pedidos al copiloto por hoy')
    expect(await lastErrorCode(b)).toBe('daily_limit')
  })

  it('texto muy largo: mensaje claro con validation, sin IA', async () => {
    await b.receive(b.mention(b.A, `revisa ${'x'.repeat(4100)}`))
    expect(b.copilot.runs).toHaveLength(0)
    expect(lastSaid()).toContain('Tu mensaje es muy largo')
    expect(await lastErrorCode(b)).toBe('validation')
  })

  it('demasiadas fotos en un pedido: lo dice, sin IA', async () => {
    await b.t.admin`
      insert into public.copilot_messages (tenant_id, chat, member_id, direction, provider_message_id, media, status, reason, created_at)
      select ${b.A.tenantId}, ${GROUP_A}, ${member}, 'in', 'ALB-' || i,
        jsonb_build_object('id', 'ALB-' || i, 'mime', 'image/jpeg', 'kind', 'image'),
        'ignored', 'album', now()
      from generate_series(1, ${COPILOT_MAX_PHOTOS + 1}) as i`
    await b.receive(b.mention(b.A, 'agrega estas fotos al 909'))
    expect(b.copilot.runs).toHaveLength(0)
    expect(lastSaid()).toContain(`por pedido recibo máximo ${COPILOT_MAX_PHOTOS}`)
  })
})

describe('M7: mismo control de plan que el panel al publicar', () => {
  it('suscripción inactiva (límites del plan encendidos): no publica y lo dice (plan_limit)', async () => {
    const [m] = await b.t.deps.data.withSystem((tx) =>
      tx.select().from(copilotMembers).where(eq(copilotMembers.id, member)),
    )
    if (!m) throw new Error('sin persona')
    const deps = {
      ...b.t.deps,
      env: { ...b.t.deps.env, PLAN_LIMITS_ENABLED: true, STRIPE_SECRET_KEY: 'sk_test_x' },
    }
    const scope = await copilotScope(deps, b.A.tenantId, m, 'test')
    const ctx = { deps, scope, member: m, timezone: 'America/Bogota', now: new Date() }
    const lines = await executePropertyOps(ctx as unknown as ActionCtx, [
      {
        kind: 'create_property',
        payload: {
          fields: {
            title: 'Casa nueva',
            propertyType: 'house',
            operationType: 'sale',
            price: 100000000,
            city: 'Chía',
            state: 'Cundinamarca',
          },
        },
        summary: [],
      },
    ])
    expect(lines.join('\n')).toContain('Activa tu suscripción')
    const rows = await b.t.admin`select id from public.properties where title = 'Casa nueva'`
    expect(rows).toEqual([])
    expect(await lastErrorCode(b)).toBe('plan_limit')
  })
})
