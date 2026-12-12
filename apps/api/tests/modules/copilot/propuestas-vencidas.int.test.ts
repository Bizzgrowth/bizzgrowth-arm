import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { expireDueProposals } from '../../../src/modules/copilot/proposals'
import { addMember, type CopilotBench, copilotBench, GROUP_A, LAURA } from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'

/*
 * Ciclo de vida de las propuestas del copiloto:
 *  - corregir una pendiente deja la anterior `superseded` («Reemplazada»), no `cancelled`;
 *  - el trabajo programado vence las pendientes cuyo plazo pasó, sin esperar a que alguien
 *    intente confirmarlas; el SÍ tardío ya no encuentra nada pendiente y no aplica nada.
 */

let b: CopilotBench
let propId = ''
const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''

const refOf = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)
const proposeEdit = (changes: Record<string, unknown>) => (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [{ action: 'edit_property', params: { property: refOf(req, 'Apto 707'), changes } }],
})

async function rows() {
  return b.t.admin<{ status: string; result: string | null }[]>`
    select status, result from public.copilot_actions
    where tenant_id = ${b.A.tenantId} order by created_at`
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 707', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca')
    returning id`
  propId = p?.id ?? ''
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
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
})

describe('propuestas del copiloto ', () => {
  it('una corrección deja la anterior «superseded» y solo la nueva queda pendiente', async () => {
    b.copilot.reply = proposeEdit({ bedrooms: 2 })
    await b.receive(b.mention(b.A, 'pon 2 habitaciones al 707'))
    b.copilot.reply = proposeEdit({ bedrooms: 3 })
    await b.receive(b.mention(b.A, 'no, mejor 3'))
    const all = await rows()
    expect(all.map((r) => r.status)).toEqual(['superseded', 'pending'])
    expect(all[0]?.result).toContain('reemplazada')
  })

  it('el trabajo programado vence las pendientes pasadas de plazo (y solo esas)', async () => {
    b.copilot.reply = proposeEdit({ bedrooms: 4 })
    await b.receive(b.mention(b.A, 'pon 4 habitaciones al 707'))
    // Dentro del plazo: no la toca.
    expect(await expireDueProposals(b.t.deps, b.clock.now())).toBe(0)
    expect((await rows()).map((r) => r.status)).toEqual(['pending'])

    const later = new Date(b.clock.now().getTime() + 11 * 60_000)
    expect(await expireDueProposals(b.t.deps, later)).toBe(1)
    expect(await rows()).toEqual([{ status: 'expired', result: 'venció sin confirmar' }])
    // Idempotente.
    expect(await expireDueProposals(b.t.deps, later)).toBe(0)

    // El SÍ tardío no encuentra nada pendiente y no cambia el apartamento.
    b.clock.set(later)
    await b.yes(b.A)
    expect(lastSaid()).toBe('No tengo nada pendiente por confirmar.')
    const [p] = await b.t.admin<{ bedrooms: number }[]>`
      select bedrooms from public.properties where id = ${propId}`
    expect(p?.bedrooms).toBe(0)
  })
})
