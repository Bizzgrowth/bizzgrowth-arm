import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { A, asTenant, attempt, type Clients, connect, type TxSql } from '../support/db/helpers'

/*
 * AUDITORÍA 2 (A7, migración 0486) — H-REESCRIBIR: la 0486 prohíbe cambiar `payload`/`kind` y
 * borrar, pero los permisos por COLUMNA (status, result, resolved_at y summary_message_id) dejan
 * reescribir una propuesta YA RESUELTA: volver una «aplicada» a «pendiente» (se podría confirmar y
 * ejecutar otra vez) o cambiar su resultado. No hay disparador que limite las transiciones.
 * Todo en transacciones que se revierten.
 */

let c: Clients

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

async function applied(tx: TxSql, phone = '+573009860999') {
  const tenant = A().tenantId
  const [m] = await tx<{ id: string }[]>`
    insert into public.copilot_members (tenant_id, name, phone)
    values (${tenant}, 'Auditoría 2', ${phone}) returning id`
  const [act] = await tx<{ id: string }[]>`
    insert into public.copilot_actions
      (tenant_id, chat, member_id, kind, payload, status, result, resolved_at, expires_at)
    values (${tenant}, 'directo:aud2', ${m?.id ?? null}, 'edit_property', '{"ops": []}'::jsonb,
      'applied', '✅ Guardado: Precio 1 → 2', now(), now() + interval '10 minutes')
    returning id`
  return act?.id ?? ''
}

describe('0486: una propuesta resuelta no se reescribe', () => {
  it('app_admin (sistema) no puede volver «aplicada» a «pendiente» ni cambiar su resultado', async () => {
    await asTenant(c.admin, null, async (tx) => {
      const id = await applied(tx)
      const revive = await attempt(
        tx,
        `update public.copilot_actions set status = 'pending', resolved_at = null where id = $1`,
        [id],
      )
      expect(revive.ok).toBe(false)
      const rewrite = await attempt(
        tx,
        `update public.copilot_actions set result = 'nunca pasó', summary_message_id = 'OTRO' where id = $1`,
        [id],
      )
      expect(rewrite.ok).toBe(false)
    })
  })

  it('app_user (administrador de la inmobiliaria, RLS) tampoco puede reescribir el resultado', async () => {
    // La propuesta aplicada queda confirmada en la copia de la base de este trabajador (la copia
    // se elimina al terminar; nadie puede borrarla: justamente lo que pide la 0486).
    const id = await c.admin.begin((tx) => applied(tx, '+573009860998'))
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const r = await attempt(
        tx,
        `update public.copilot_actions set status = 'cancelled', result = 'alterado' where id = $1`,
        [id],
      )
      expect(r).toMatchObject({ ok: false })
    })
  })
})
