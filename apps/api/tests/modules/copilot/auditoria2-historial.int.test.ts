import type { CopilotHistoryPage } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, type CopilotBench, copilotBench } from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'

/*
 * AUDITORÍA 2 (A7 historial inmutable · E1 copiloto visible en la Bandeja) — H-OCULTO:
 * «Quitar» a una persona del copiloto (DELETE /v1/tenant/copilot/members/:id) pone `member_id` en
 * null en su bitácora y sus propuestas (ON DELETE SET NULL, 0486) y la Bandeja trata toda fila sin
 * persona como «intento ignorado» (`history.ts` `isAttempt`): sus pedidos y las respuestas del
 * copiloto dejan de verse. Un administrador puede así «borrar» de la plataforma el historial de una
 * persona del equipo con un clic, aunque la base lo conserve.
 */

let b: CopilotBench
const PERSON = '+573001110301'
let memberId = ''

beforeAll(async () => {
  b = await copilotBench()
  memberId = (await addMember(b.A.client, { name: 'Persona', phone: PERSON, canEdit: true })).id
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

const thread = async () => {
  const r = await b.A.client.get<CopilotHistoryPage>(
    `/v1/tenant/copilot/history/thread?chat=${encodeURIComponent(`directo:${memberId}`)}`,
  )
  expect(r.status).toBe(200)
  return r.body.data.items.filter((i) => i.type === 'message')
}

describe('H-OCULTO: quitar a la persona oculta su historial en la Bandeja', () => {
  it('antes y después de quitarla, su pedido y la respuesta se siguen viendo', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'RESPUESTA-AUDITORIA' })
    await b.receive(b.msg(b.A, { phone: PERSON, text: 'PEDIDO-AUDITORIA', isGroup: false }))
    const before = await thread()
    expect(before.map((m) => m.text).sort()).toEqual(['PEDIDO-AUDITORIA', 'RESPUESTA-AUDITORIA'])

    const del = await b.A.client.del(`/v1/tenant/copilot/members/${memberId}`)
    expect(del.status).toBe(200)
    // La base conserva el texto…
    const [kept] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and text in ('PEDIDO-AUDITORIA', 'RESPUESTA-AUDITORIA')`
    expect(kept?.n).toBe(2)
    // …pero la Bandeja (solo lectura, administradores) ya no lo muestra.
    const after = await thread()
    expect(after.map((m) => m.text ?? '(oculto)').sort()).toEqual([
      'PEDIDO-AUDITORIA',
      'RESPUESTA-AUDITORIA',
    ])
    expect(after.every((m) => !m.ignored)).toBe(true)
  })
})
