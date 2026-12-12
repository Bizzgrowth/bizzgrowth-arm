import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../src/db/client'
import { A, asTenant, attempt, B, type Clients, connect, seed, urls } from '../support/db/helpers'

/*
 * Paridad de permisos a nivel SQL (migración 0012): la base deniega lo mismo que la API
 * (matriz de packages/contracts/src/permissions.ts), la auditoría es solo inserción y está
 * encadenada con hash, y las cuotas solo se consumen por la función del contexto.
 */

let c: Clients
const superuser = () => createSqlClient(urls().superuser, { max: 1 })
beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

const as = (role: 'admin' | 'agent' | 'read_only') => ({
  tenantId: A().tenantId,
  userId: seed.user('andina', role),
  role,
})

async function visibleRows(role: 'admin' | 'agent' | 'read_only', table: string) {
  return asTenant(c.app, as(role), async (tx) => {
    const r = await attempt(tx, `select count(*)::int as n from public.${table}`)
    return r.ok ? Number(r.rows[0]?.n) : -1
  })
}

describe('RLS alineada con la matriz de permisos', () => {
  it('read_only no ve documentos ni contactos excluidos (la API responde 404)', async () => {
    for (const t of ['documents', 'document_chunks', 'excluded_contacts']) {
      expect(await visibleRows('read_only', t), t).toBe(0)
      expect(await visibleRows('agent', t), t).toBeGreaterThan(0)
    }
  })

  it('Todos ven el estado de los números y sus vías; solo admin los cambia', async () => {
    for (const t of ['whatsapp_numbers', 'whatsapp_channels']) {
      for (const role of ['read_only', 'agent', 'admin'] as const) {
        expect(await visibleRows(role, t), `${role} ${t}`).toBeGreaterThan(0)
      }
    }
    for (const role of ['read_only', 'agent'] as const) {
      await asTenant(c.app, as(role), async (tx) => {
        const upd = await attempt(tx, `update public.whatsapp_numbers set name = 'x'`)
        expect(upd.ok ? upd.count : upd.code, role).toBe(0)
        // Archivado: no toca el límite de números (el trigger), así decide solo la RLS.
        const ins = await attempt(
          tx,
          'insert into public.whatsapp_numbers (tenant_id, name, archived_at) values ($1, $2, now())',
          [A().tenantId, 'x'],
        )
        expect(ins.ok ? 'ok' : ins.code, role).toBe('42501')
      })
    }
  })

  it('agent no ve automatizaciones, suscripción, notificaciones ni auditoría', async () => {
    for (const t of [
      'tenant_automations',
      'subscriptions',
      'notification_logs',
      'audit_log',
      'api_keys',
      'integration_settings',
      'tenant_usage',
    ]) {
      expect(await visibleRows('agent', t), t).toBe(0)
      expect(await visibleRows('admin', t), t).toBeGreaterThan(0)
    }
  })

  it('read_only sí ve la operación (propiedades, leads, citas, escalaciones)', async () => {
    for (const t of ['properties', 'leads', 'appointments', 'escalations', 'owners']) {
      expect(await visibleRows('read_only', t), t).toBeGreaterThan(0)
    }
  })
})

describe('audit_log a prueba de manipulación', () => {
  it('app_user no puede modificar ni borrar entradas (ni siendo admin)', async () => {
    await asTenant(c.app, as('admin'), async (tx) => {
      const upd = await attempt(tx, `update public.audit_log set action = 'x'`)
      expect(upd.ok ? 'ok' : upd.code).toBe('42501')
      const del = await attempt(tx, 'delete from public.audit_log')
      expect(del.ok ? 'ok' : del.code).toBe('42501')
    })
  })

  it('app_admin (BYPASSRLS) tampoco puede modificar, borrar ni vaciar la bitácora', async () => {
    await c.admin.begin(async (tx) => {
      for (const q of [
        `update public.audit_log set action = 'x'`,
        'delete from public.audit_log',
        'truncate public.audit_log',
      ]) {
        const r = await attempt(tx, q)
        expect(r.ok ? 'ok' : r.code, q).toBe('42501')
      }
    })
  })

  it('ni un rol que ignora RLS: el trigger rechaza UPDATE y DELETE directos', async () => {
    const su = superuser()
    try {
      await su.begin(async (tx) => {
        for (const q of [
          `update public.audit_log set action = 'x'`,
          'delete from public.audit_log',
        ]) {
          const r = await attempt(tx, q)
          expect(r.ok ? 'ok' : r.code, q).toBe('42501')
        }
      })
    } finally {
      await su.end({ timeout: 5 })
    }
  })

  it('borrar un tenant borra su bitácora en cascada (derecho de supresión)', async () => {
    const su = superuser()
    try {
      await su.begin(async (tx) => {
        await tx`delete from public.tenants where id = ${B().tenantId}`
        const [r] = await tx<{ n: number }[]>`
          select count(*)::int as n from public.audit_log where tenant_id = ${B().tenantId}`
        expect(r?.n).toBe(0)
        throw new Error('rollback')
      })
    } catch (err) {
      if ((err as Error).message !== 'rollback') throw err
    } finally {
      await su.end({ timeout: 5 })
    }
  })

  it('cada inserción queda encadenada y la cadena del tenant verifica', async () => {
    await asTenant(c.app, as('admin'), async (tx) => {
      await tx`insert into public.audit_log (tenant_id, actor_user_id, action, entity)
               values (${A().tenantId}, ${A().userId}, 'test.chain', 'test')`
      const [row] = await tx<{ chain_seq: string; prev_hash: string; row_hash: string }[]>`
        select chain_seq, prev_hash, row_hash from public.audit_log
        where action = 'test.chain' order by chain_seq desc limit 1`
      expect(Number(row?.chain_seq)).toBeGreaterThan(0)
      expect(row?.prev_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(row?.row_hash).toMatch(/^[0-9a-f]{64}$/)
    })
    const [v] = await c.admin<{ checked: string; first_broken_seq: string | null }[]>`
      select * from public.verify_audit_chain(${B().tenantId})`
    expect(Number(v?.checked)).toBeGreaterThan(0)
    expect(v?.first_broken_seq).toBeNull()
  })

  it('verify_audit_chain detecta una fila alterada (aunque se salten los triggers)', async () => {
    const su = superuser()
    try {
      await su.begin(async (tx) => {
        await tx`set local session_replication_role = replica`
        const [target] = await tx<{ id: string }[]>`
          select id from public.audit_log where tenant_id = ${A().tenantId}
          order by chain_seq limit 1`
        await tx`update public.audit_log set action = 'alterada' where id = ${target?.id ?? ''}`
        await tx`set local session_replication_role = origin`
        const [v] = await tx<{ first_broken_seq: string | null }[]>`
          select * from public.verify_audit_chain(${A().tenantId})`
        expect(v?.first_broken_seq).not.toBeNull()
        throw new Error('rollback')
      })
    } catch (err) {
      if ((err as Error).message !== 'rollback') throw err
    } finally {
      await su.end({ timeout: 5 })
    }
  })
})

describe('cuotas por tenant (consume_tenant_quota)', () => {
  it('cuenta por tenant del contexto y se niega al llegar al límite', async () => {
    await asTenant(c.app, as('read_only'), async (tx) => {
      const take = async () => {
        const [r] = await tx<
          { n: number }[]
        >`select public.consume_tenant_quota('ai_requests', 2) as n`
        return r?.n
      }
      expect(await take()).toBe(1)
      expect(await take()).toBe(2)
      expect(await take()).toBe(-1)
    })
  })

  it('app_user no puede escribir el contador directamente', async () => {
    await asTenant(c.app, as('admin'), async (tx) => {
      const r = await attempt(
        tx,
        `insert into public.tenant_usage (tenant_id, metric, period, count) values ($1, 'ai_requests', current_date, 0)`,
        [A().tenantId],
      )
      expect(r.ok ? 'ok' : r.code).toBe('42501')
      const u = await attempt(tx, 'update public.tenant_usage set count = 0')
      expect(u.ok ? 'ok' : u.code).toBe('42501')
    })
  })

  it('sin contexto de tenant la función falla', async () => {
    await asTenant(c.app, null, async (tx) => {
      const r = await attempt(tx, `select public.consume_tenant_quota('ai_requests', 10)`)
      expect(r.ok ? 'ok' : r.code).toBe('42501')
    })
  })
})
