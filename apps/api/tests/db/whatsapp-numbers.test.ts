import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../src/db/client'
import { A, asTenant, attempt, B, type Clients, connect, seed, urls } from '../support/db/helpers'

/*
 * (migraciones 0300–0303): números de WhatsApp (bandejas) con DOS inmobiliarias —
 * unicidad global del número vigente, límite por inmobiliaria, coherencia vía ↔ número ↔ tenant,
 * resumen de la conversación por trigger, lecturas personales y el relleno 0302 (dos vías del
 * mismo número se agrupan en una bandeja; un número repetido en otra inmobiliaria queda con aviso).
 */

let c: Clients
beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

const admin = (t: 'andina' | 'caribe') => ({
  tenantId: seed.tenant(t),
  userId: seed.user(t, 'admin'),
  role: 'admin' as const,
})

const numberOf = async (tenantId: string) => {
  const [n] = await c.admin<{ id: string; active: string }[]>`
    select id, active_channel_id as active from public.whatsapp_numbers
    where tenant_id = ${tenantId} and archived_at is null order by created_at limit 1`
  return n
}

describe('bandejas: unicidad, límite y coherencia', () => {
  it('el mismo número vigente no puede estar en dos inmobiliarias', async () => {
    await asTenant(c.app, admin('andina'), async (tx) => {
      const n = await numberOf(A().tenantId)
      const own = await attempt(
        tx,
        `update public.whatsapp_numbers set phone_e164 = '+573001119999' where id = $1`,
        [n?.id],
      )
      expect(own.ok).toBe(true)
      // Archivado en otra inmobiliaria: no bloquea (el índice único es solo de los vigentes).
    })
    await c.admin
      .begin(async (tx) => {
        const a = await numberOf(A().tenantId)
        const b = await numberOf(B().tenantId)
        await tx`update public.whatsapp_numbers set phone_e164 = '+573001119999' where id = ${a?.id ?? ''}`
        const dup = await tx
          .savepoint(
            (sp) =>
              sp`update public.whatsapp_numbers set phone_e164 = '+573001119999' where id = ${b?.id ?? ''}`,
          )
          .then(() => 'ok')
          .catch((e: { code?: string }) => e.code)
        expect(dup).toBe('23505')
        await tx`update public.whatsapp_numbers set archived_at = now(), is_default = false, active_channel_id = null where id = ${a?.id ?? ''}`
        await tx`update public.whatsapp_numbers set phone_e164 = '+573001119999' where id = ${b?.id ?? ''}`
        throw new Error('rollback')
      })
      .catch((e: Error) => {
        if (e.message !== 'rollback') throw e
      })
  })

  it('límite de números vigentes (por defecto 1): el segundo se rechaza', async () => {
    await asTenant(c.app, admin('andina'), async (tx) => {
      const r = await attempt(
        tx,
        'insert into public.whatsapp_numbers (tenant_id, name) values ($1, $2)',
        [A().tenantId, 'Otro'],
      )
      expect(r.ok ? 'ok' : r.code).toBe('23514')
      // Archivado no cuenta para el límite.
      const archived = await attempt(
        tx,
        'insert into public.whatsapp_numbers (tenant_id, name, archived_at) values ($1, $2, now())',
        [A().tenantId, 'Archivado'],
      )
      expect(archived.ok).toBe(true)
    })
  })

  it('la vía activa debe ser de ESE número y la vía de un mensaje del mismo tenant', async () => {
    const a = await numberOf(A().tenantId)
    const b = await numberOf(B().tenantId)
    await asTenant(c.app, admin('andina'), async (tx) => {
      const foreignActive = await attempt(
        tx,
        'update public.whatsapp_numbers set active_channel_id = $1 where id = $2',
        [b?.active, a?.id],
      )
      expect(foreignActive.ok ? 'ok' : foreignActive.code).toBe('23514')
      const [conv] = await tx`select id from public.conversations limit 1`
      const msg = await attempt(
        tx,
        `insert into public.messages (tenant_id, conversation_id, role, content, channel_id)
         values ($1, $2, 'user', 'x', $3)`,
        [A().tenantId, conv?.id, b?.active],
      )
      expect(msg.ok ? 'ok' : msg.code).toBe('23514')
    })
  })

  it('una vía de WhatsApp siempre tiene número y el predeterminado es del número', async () => {
    await asTenant(c.app, admin('andina'), async (tx) => {
      const noNumber = await attempt(
        tx,
        `insert into public.whatsapp_channels (tenant_id, provider, name) values ($1, 'twilio', 'x')`,
        [A().tenantId],
      )
      expect(noNumber.ok ? 'ok' : noNumber.code).toBe('23514')
      const n = await numberOf(A().tenantId)
      const def = await attempt(
        tx,
        `update public.whatsapp_channels set is_default = true where number_id = $1`,
        [n?.id],
      )
      expect(def.ok ? 'ok' : def.code).toBe('23514')
    })
  })
})

describe('resumen de la conversación y lecturas ', () => {
  it('insertar un mensaje actualiza el resumen; un mensaje anterior no lo pisa', async () => {
    await asTenant(c.app, admin('andina'), async (tx) => {
      const [conv] = await tx`select id from public.conversations order by created_at limit 1`
      const n = await numberOf(A().tenantId)
      await tx`insert into public.messages (tenant_id, conversation_id, role, content, channel_id, created_at)
        values (${A().tenantId}, ${conv?.id}, 'user', ${'x'.repeat(200)}, ${n?.active ?? null}, now() + interval '1 hour')`
      await tx`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
        values (${A().tenantId}, ${conv?.id}, 'assistant', 'viejo', now() - interval '10 days')`
      const [s] =
        await tx`select last_message_role as role, char_length(last_message_preview) as len,
        last_inbound_channel_id as via, last_inbound_provider as provider, reopen_sent_at
        from public.conversations where id = ${conv?.id}`
      expect(s).toEqual({
        role: 'user',
        len: 140,
        via: n?.active,
        provider: 'evolution',
        reopen_sent_at: null,
      })
    })
  })

  it('cada usuario solo ve y escribe SUS lecturas', async () => {
    const agent = {
      tenantId: A().tenantId,
      userId: seed.user('andina', 'agent'),
      role: 'agent' as const,
    }
    await asTenant(c.app, agent, async (tx) => {
      const [r] = await tx`select count(*)::int as n from public.conversation_reads`
      expect(r?.n).toBe(0)
      const [conv] = await tx`select id from public.conversations limit 1`
      const other = await attempt(
        tx,
        'insert into public.conversation_reads (user_id, conversation_id, tenant_id) values ($1, $2, $3)',
        [seed.user('andina', 'admin'), conv?.id, A().tenantId],
      )
      expect(other.ok ? 'ok' : other.code).toBe('42501')
      const own = await attempt(
        tx,
        'insert into public.conversation_reads (user_id, conversation_id, tenant_id) values ($1, $2, $3)',
        [agent.userId, conv?.id, A().tenantId],
      )
      expect(own.ok).toBe(true)
    })
  })
})

describe('relleno 0302 (idempotente) con dos vías del mismo número y uno repetido entre tenants', () => {
  it('agrupa, elige la activa, avisa el repetido y no pierde nada', async () => {
    const su = createSqlClient(urls().superuser, { max: 1 })
    const file = readFileSync(
      path.join(import.meta.dirname, '../../src/db/migrations/0302_canales_numeros_relleno.sql'),
      'utf8',
    )
    // Solo el bloque DO (los ALTER del archivo ya se aplicaron en la migración real).
    const block = file.slice(file.indexOf('DO $$'), file.lastIndexOf('$$;') + 3)
    try {
      await su.begin(async (tx) => {
        await tx`alter table public.whatsapp_channels drop constraint whatsapp_channels_number_check`
        // Como en la migración: el límite lo ajusta el paso 5 del relleno.
        await tx`alter table public.whatsapp_numbers disable trigger trg_whatsapp_numbers_guard`
        // El relleno recorre por tenant: el primero se queda el número; el otro, el aviso.
        const [a = '', b = ''] = [A().tenantId, B().tenantId].sort()
        await tx`update public.tenants set whatsapp_numbers_limit = 1 where id in (${a}, ${b})`
        const [evo] =
          await tx`insert into public.whatsapp_channels (tenant_id, provider, name, status, phone_number, is_default)
          values (${a}, 'evolution', 'QR', 'connected', '+57 300 777 0000', false) returning id`
        const [meta] =
          await tx`insert into public.whatsapp_channels (tenant_id, provider, name, status, phone_number)
          values (${a}, 'meta', 'API', 'disconnected', '573007770000') returning id`
        await tx`insert into public.whatsapp_channels (tenant_id, provider, name, status, phone_number)
          values (${b}, 'twilio', 'Repetido', 'connected', '+573007770000')`
        await tx.unsafe(block)
        await tx.unsafe(block) // idempotente
        const rows = await tx`select n.tenant_id, n.phone_e164, n.active_channel_id, n.last_error,
            (select count(*)::int from public.whatsapp_channels w where w.number_id = n.id) as routes
          from public.whatsapp_numbers n
          where n.id in (select number_id from public.whatsapp_channels where id = ${evo?.id} or id = ${meta?.id}
                         or (tenant_id = ${b} and provider = 'twilio'))`
        const mine = rows.find((r) => r.tenant_id === a)
        const theirs = rows.find((r) => r.tenant_id === b)
        expect(rows).toHaveLength(2)
        expect(mine).toMatchObject({
          phone_e164: '+573007770000',
          active_channel_id: evo?.id,
          routes: 2,
        })
        expect(theirs).toMatchObject({
          phone_e164: null,
          last_error: 'Número repetido en otra cuenta',
        })
        const [lim] =
          await tx`select whatsapp_numbers_limit as l from public.tenants where id = ${a}`
        expect(Number(lim?.l)).toBeGreaterThanOrEqual(2)
        throw new Error('rollback')
      })
    } catch (e) {
      if ((e as Error).message !== 'rollback') throw e
    } finally {
      await su.end({ timeout: 5 })
    }
  })
})
