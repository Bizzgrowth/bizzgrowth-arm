import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { A, asTenant, attempt, type Clients, connect, type TxSql } from '../support/db/helpers'

/*
 * (migración 0486) — el historial del copiloto es un REGISTRO DE AUDITORÍA:
 *   - `copilot_messages`: de solo agregar para app_user y app_admin (sin UPDATE ni DELETE);
 *   - `copilot_actions`: solo las transiciones de estado (status, result, resolved_at y, para el
 *     sistema, summary_message_id); nunca `payload` ni `kind`; sin DELETE;
 *   - la purga (`copilot_purge_retention`) borra SOLO intentos de desconocidos y códigos de más de
 *     30 días, aunque se le pase una fecha futura.
 * Todo en transacciones que se revierten (el seed no cambia).
 */

let c: Clients
const DAY = 86_400_000
const DENIED = '42501'

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

/** Persona, mensaje y propuesta de la inmobiliaria A dentro de la transacción (como sistema). */
async function sow(tx: TxSql) {
  const tenant = A().tenantId
  const [m] = await tx<{ id: string }[]>`
    insert into public.copilot_members (tenant_id, name, phone)
    values (${tenant}, 'Prueba 0486', '+573009860486') returning id`
  const [msg] = await tx<{ id: string }[]>`
    insert into public.copilot_messages (tenant_id, chat, member_id, direction, text, status)
    values (${tenant}, 'directo:x', ${m?.id ?? null}, 'in', 'cambia el 101', 'handled') returning id`
  const [act] = await tx<{ id: string }[]>`
    insert into public.copilot_actions (tenant_id, chat, member_id, kind, payload, expires_at)
    values (${tenant}, 'directo:x', ${m?.id ?? null}, 'edit_property', '{"ops": []}'::jsonb, now() + interval '10 minutes')
    returning id`
  return { member: m?.id ?? '', message: msg?.id ?? '', action: act?.id ?? '' }
}

describe('0486: copilot_messages de solo agregar', () => {
  it('app_admin (sistema) inserta pero no actualiza ni borra', async () => {
    await asTenant(c.admin, null, async (tx) => {
      const s = await sow(tx)
      const upd = await attempt(
        tx,
        `update public.copilot_messages set text = 'otro' where id = $1`,
        [s.message],
      )
      expect(upd).toMatchObject({ ok: false, code: DENIED })
      const del = await attempt(tx, 'delete from public.copilot_messages where id = $1', [
        s.message,
      ])
      expect(del).toMatchObject({ ok: false, code: DENIED })
    })
  })

  it('app_user (administrador de la inmobiliaria) tampoco', async () => {
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const upd = await attempt(tx, `update public.copilot_messages set text = 'otro'`)
      expect(upd).toMatchObject({ ok: false, code: DENIED })
      const del = await attempt(tx, 'delete from public.copilot_messages')
      expect(del).toMatchObject({ ok: false, code: DENIED })
    })
  })
})

describe('0486: copilot_actions solo cambia de estado', () => {
  it('app_admin: status/result/resolved_at/summary_message_id sí; payload, kind y DELETE no', async () => {
    await asTenant(c.admin, null, async (tx) => {
      const s = await sow(tx)
      const ok = await attempt(
        tx,
        `update public.copilot_actions set status = 'cancelled', result = 'x', resolved_at = now(), summary_message_id = 'W1' where id = $1`,
        [s.action],
      )
      expect(ok).toMatchObject({ ok: true, count: 1 })
      for (const q of [
        `update public.copilot_actions set payload = '{"ops": [1]}'::jsonb where id = $1`,
        `update public.copilot_actions set kind = 'set_owner' where id = $1`,
        'delete from public.copilot_actions where id = $1',
      ]) {
        expect(await attempt(tx, q, [s.action])).toMatchObject({ ok: false, code: DENIED })
      }
    })
  })

  it('app_user: no puede cambiar el payload ni borrar', async () => {
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      for (const q of [
        `update public.copilot_actions set payload = '{}'::jsonb`,
        `update public.copilot_actions set summary_message_id = 'W2'`,
        'delete from public.copilot_actions',
      ]) {
        expect(await attempt(tx, q)).toMatchObject({ ok: false, code: DENIED })
      }
    })
  })

  it('quitar a la persona no borra sus propuestas ni su bitácora (member_id queda en null)', async () => {
    await asTenant(c.admin, null, async (tx) => {
      const s = await sow(tx)
      await tx`delete from public.copilot_members where id = ${s.member}`
      const [a] = await tx<{ member_id: string | null }[]>`
        select member_id from public.copilot_actions where id = ${s.action}`
      const [m] = await tx<{ member_id: string | null }[]>`
        select member_id from public.copilot_messages where id = ${s.message}`
      expect(a).toEqual({ member_id: null })
      expect(m).toEqual({ member_id: null })
    })
  })
})

describe('0486: purga con filtro fijo', () => {
  it('borra solo intentos de desconocidos y códigos de más de 30 días', async () => {
    await asTenant(c.admin, null, async (tx) => {
      const tenant = A().tenantId
      const s = await sow(tx)
      const old = new Date(Date.now() - 40 * DAY)
      await tx`
        insert into public.copilot_messages (tenant_id, chat, direction, text, status, reason, created_at) values
          (${tenant}, 'g@g.us', 'in', null, 'ignored', 'unknown_sender', ${old}),
          (${tenant}, 'g@g.us', 'in', null, 'ignored', 'pairing_failed', ${old}),
          (${tenant}, 'g@g.us', 'in', 'pedido viejo', 'handled', null, ${old}),
          (${tenant}, 'g@g.us', 'out', 'respuesta vieja', 'sent', null, ${old}),
          (${tenant}, 'g@g.us', 'in', null, 'ignored', 'unknown_sender', now())`
      await tx`
        insert into public.copilot_pairing_codes (tenant_id, member_id, code_hash, status, expires_at, created_at) values
          (${tenant}, ${s.member}, ${'a'.repeat(64)}, 'used', ${old}, ${old}),
          (${tenant}, ${s.member}, ${'b'.repeat(64)}, 'pending', now() + interval '15 minutes', now())`
      // Una fecha futura no adelanta nada (la función usa como máximo «ahora»).
      const future = new Date(Date.now() + 365 * DAY).toISOString()
      const [r] = await tx<{ attempts: number; codes: number }[]>`
        select * from public.copilot_purge_retention(${future}::timestamptz)`
      expect(r).toEqual({ attempts: 2, codes: 1 })
      const left = await tx<{ text: string | null; reason: string | null }[]>`
        select text, reason from public.copilot_messages
        where tenant_id = ${tenant} and chat = 'g@g.us' order by text nulls last`
      expect(left).toEqual([
        { text: 'pedido viejo', reason: null },
        { text: 'respuesta vieja', reason: null },
        { text: null, reason: 'unknown_sender' },
      ])
      const codes = await tx<{ code_hash: string }[]>`
        select code_hash from public.copilot_pairing_codes where member_id = ${s.member}`
      expect(codes).toEqual([{ code_hash: 'b'.repeat(64) }])
    })
  })

  it('app_user no puede ejecutar la purga', async () => {
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const r = await attempt(tx, 'select * from public.copilot_purge_retention(now())')
      expect(r).toMatchObject({ ok: false, code: DENIED })
    })
  })
})
