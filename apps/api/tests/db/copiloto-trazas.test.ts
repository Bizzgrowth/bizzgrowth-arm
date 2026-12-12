import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { A, asTenant, attempt, B, type Clients, connect, seed } from '../support/db/helpers'

/*
 * (migración 0490) — `copilot_turn_traces` (traza de la IA de cada pedido al copiloto): la
 * escribe solo el sistema, es de SOLO AGREGAR (nadie la actualiza ni la borra) y la lee solo el
 * administrador de SU inmobiliaria (RLS). Todo en transacciones que se revierten.
 */

let c: Clients
const DENIED = '42501'

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

const insert = `insert into public.copilot_turn_traces (tenant_id, chat, request_id, kind, trace, duration_ms)
  values ($1, 'directo:x', 'W-0490', 'turn', '{"steps": []}'::jsonb, 1200) returning id`

describe('0490: copilot_turn_traces', () => {
  it('el sistema inserta, pero no actualiza ni borra', async () => {
    await asTenant(c.admin, null, async (tx) => {
      const ins = await attempt(tx, insert, [A().tenantId])
      expect(ins).toMatchObject({ ok: true, count: 1 })
      const upd = await attempt(tx, `update public.copilot_turn_traces set duration_ms = 1`)
      expect(upd).toMatchObject({ ok: false, code: DENIED })
      const del = await attempt(tx, 'delete from public.copilot_turn_traces')
      expect(del).toMatchObject({ ok: false, code: DENIED })
    })
  })

  it('solo el administrador de su inmobiliaria la lee; nadie de la app escribe', async () => {
    const [row] = await c.admin<{ id: string }[]>`
      insert into public.copilot_turn_traces (tenant_id, chat, request_id, kind, trace, duration_ms)
      values (${A().tenantId}, 'directo:x', 'W-0490-L', 'turn', '{"steps": []}'::jsonb, 10)
      returning id`
    // (La fila queda en la copia de la base de este trabajador: nadie de la app la puede borrar.)
    const read = 'select id from public.copilot_turn_traces where id = $1'
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      expect(await attempt(tx, read, [row?.id])).toMatchObject({ ok: true, count: 1 })
      expect(await attempt(tx, insert, [A().tenantId])).toMatchObject({ ok: false })
      const upd = await attempt(tx, 'update public.copilot_turn_traces set duration_ms = 1')
      expect(upd).toMatchObject({ ok: false, code: DENIED })
    })
    const agent = { ...A(), userId: seed.user('andina', 'agent'), role: 'agent' as const }
    await asTenant(c.app, agent, async (tx) => {
      expect(await attempt(tx, read, [row?.id])).toMatchObject({ ok: true, count: 0 })
    })
    await asTenant(c.app, { ...B(), role: 'admin' }, async (tx) => {
      expect(await attempt(tx, read, [row?.id])).toMatchObject({ ok: true, count: 0 })
    })
  })
})
