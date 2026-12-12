import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedDatabase } from '../../src/db/seed/index'
import {
  A,
  type Attempt,
  asTenant,
  attempt,
  B,
  type Clients,
  connect,
  seed,
  tenantTables,
} from '../support/db/helpers'

/** Bloqueado = sin filas afectadas/visibles o permiso denegado (42501). */
function expectBlocked(r: Attempt, label: string) {
  if (r.ok) {
    const value = r.rows[0]?.n
    const visible = typeof value === 'number' ? value : r.count
    expect(visible, label).toBe(0)
  } else {
    expect(r.code, `${label}: ${r.message}`).toBe('42501')
  }
}

let c: Clients
let tables: string[]

beforeAll(async () => {
  c = connect()
  // Otros archivos del mismo trabajador pueden haber tocado filas del seed: se restaura
  // (el seed es idempotente) para que la precondición no dependa del orden de los archivos.
  await seedDatabase(c.adminDb.db)
  tables = [...(await tenantTables(c.admin)), 'tenants']
})
afterAll(async () => {
  await c.close()
})

const col = (table: string) => (table === 'tenants' ? 'id' : 'tenant_id')

describe('precondición: el seed tiene filas de ambos tenants en cada tabla de tenant', () => {
  it('cada tabla tiene datos de A y de B (vía app_admin)', async () => {
    for (const t of tables) {
      for (const tenant of [A().tenantId, B().tenantId]) {
        const [row] = await c.admin.unsafe(
          `select count(*)::int as n from public.${t} where ${col(t)} = $1`,
          [tenant],
        )
        expect(row?.n, `${t} sin filas para ${tenant}`).toBeGreaterThan(0)
      }
    }
  })
})

describe('aislamiento entre tenants (app_user)', () => {
  it('admin de A no ve, ni actualiza, ni borra filas de B en ninguna tabla', async () => {
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      for (const t of tables) {
        const k = col(t)
        expectBlocked(
          await attempt(tx, `select count(*)::int as n from public.${t} where ${k} = $1`, [
            B().tenantId,
          ]),
          `select ${t}`,
        )
        const setClause = t === 'tenants' ? 'name = name' : `${k} = ${k}`
        expectBlocked(
          await attempt(tx, `update public.${t} set ${setClause} where ${k} = $1`, [B().tenantId]),
          `update ${t}`,
        )
        expectBlocked(
          await attempt(tx, `delete from public.${t} where ${k} = $1`, [B().tenantId]),
          `delete ${t}`,
        )
      }
    })
  })

  it('sin app.tenant_id no se ve nada en ninguna tabla', async () => {
    await asTenant(c.app, null, async (tx) => {
      for (const t of tables) {
        expectBlocked(
          await attempt(tx, `select count(*)::int as n from public.${t}`),
          `select ${t}`,
        )
      }
    })
  })

  it('con contexto A, cada tabla legible muestra solo filas de A (control positivo)', async () => {
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      let readable = 0
      for (const t of tables) {
        const r = await attempt(
          tx,
          `select count(*)::int as n, count(*) filter (where ${col(t)} <> $1)::int as foreign_rows from public.${t}`,
          [A().tenantId],
        )
        if (!r.ok) continue
        readable++
        expect(r.rows[0]?.foreign_rows, t).toBe(0)
      }
      expect(readable).toBeGreaterThan(25)
    })
  })

  it('no se pueden insertar filas en otro tenant', async () => {
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const lead = await attempt(
        tx,
        `insert into public.leads (tenant_id, phone) values ($1, '+573000000001')`,
        [B().tenantId],
      )
      expect(lead.ok ? 'ok' : lead.code).toBe('42501')
      const prop = await attempt(
        tx,
        `insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
         values ($1, 'x', 'house', 'sale', 1, 'Medellín', 'Antioquia')`,
        [B().tenantId],
      )
      expect(prop.ok ? 'ok' : prop.code).toBe('42501')
      // Mover una fila propia a otro tenant tampoco (WITH CHECK).
      const move = await attempt(
        tx,
        `update public.leads set tenant_id = $1 where tenant_id = $2`,
        [B().tenantId, A().tenantId],
      )
      expect(move.ok ? 'ok' : move.code).toBe('42501')
    })
  })

  it('app_user no tiene BYPASSRLS ni acceso al esquema auth', async () => {
    const [role] =
      await c.app`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`
    expect(role).toEqual({ rolbypassrls: false, rolsuper: false })
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const r = await attempt(tx, 'select count(*) from auth."user"')
      expect(r.ok ? 'ok' : r.code).toBe('42501')
    })
  })
})

describe('rol read_only', () => {
  const ro = () => ({
    tenantId: A().tenantId,
    userId: seed.user('andina', 'read_only'),
    role: 'read_only' as const,
  })

  it('no puede actualizar ni borrar en ninguna tabla de su tenant', async () => {
    await asTenant(c.app, ro(), async (tx) => {
      for (const t of tables) {
        const k = col(t)
        const setClause = t === 'tenants' ? 'name = name' : `${k} = ${k}`
        expectBlocked(
          await attempt(tx, `update public.${t} set ${setClause} where ${k} = $1`, [A().tenantId]),
          `update ${t}`,
        )
        // dashboard_chat_messages: excepción documentada (su propio historial); aquí no
        // tiene mensajes propios, así que tampoco borra nada.
        expectBlocked(
          await attempt(tx, `delete from public.${t} where ${k} = $1`, [A().tenantId]),
          `delete ${t}`,
        )
      }
    })
  })

  it('no puede insertar datos de negocio', async () => {
    await asTenant(c.app, ro(), async (tx) => {
      const inserts: [string, unknown[]][] = [
        [
          `insert into public.leads (tenant_id, phone) values ($1, '+573000000002')`,
          [A().tenantId],
        ],
        [
          `insert into public.owners (tenant_id, name, phone) values ($1, 'x', '+573000000003')`,
          [A().tenantId],
        ],
        [
          `insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
           values ($1, 'x', 'house', 'sale', 1, 'Medellín', 'Antioquia')`,
          [A().tenantId],
        ],
        [
          `insert into public.appointments (tenant_id, lead_id, scheduled_at) values ($1, $2, now())`,
          [A().tenantId, seed.lead('andina', 'new')],
        ],
        [`insert into public.escalations (tenant_id, reason) values ($1, 'x')`, [A().tenantId]],
        [
          `insert into public.excluded_contacts (tenant_id, phone) values ($1, '+573000000004')`,
          [A().tenantId],
        ],
        [
          `insert into public.audit_log (tenant_id, action, entity) values ($1, 'x', 'y')`,
          [A().tenantId],
        ],
      ]
      for (const [q, p] of inserts) {
        const r = await attempt(tx, q, p)
        expect(r.ok ? 'ok' : r.code, q).toBe('42501')
      }
    })
  })

  it('sí puede leer los datos de su tenant', async () => {
    await asTenant(c.app, ro(), async (tx) => {
      const [row] = await tx`select count(*)::int as n from public.leads`
      expect(row?.n).toBe(7)
    })
  })
})

describe('permisos por rol dentro del tenant', () => {
  const agent = () => ({
    tenantId: A().tenantId,
    userId: seed.user('andina', 'agent'),
    role: 'agent' as const,
  })

  it('agent crea y edita leads pero no borra leads ni propiedades; admin sí', async () => {
    await asTenant(c.app, agent(), async (tx) => {
      const ins = await attempt(
        tx,
        `insert into public.leads (tenant_id, phone) values ($1, '+573000000005')`,
        [A().tenantId],
      )
      expect(ins.ok).toBe(true)
      const upd = await attempt(tx, `update public.leads set notes = 'nota' where tenant_id = $1`, [
        A().tenantId,
      ])
      expect(upd.ok && upd.count).toBeGreaterThan(0)
      expectBlocked(await attempt(tx, 'delete from public.leads'), 'delete leads (agent)')
      expectBlocked(await attempt(tx, 'delete from public.properties'), 'delete properties (agent)')
      expectBlocked(
        await attempt(tx, 'select count(*)::int as n from public.api_keys'),
        'api_keys (agent)',
      )
    })
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const del = await attempt(tx, `delete from public.leads where status = 'lost'`)
      expect(del.ok && del.count).toBe(1)
    })
  })

  it('el plan del tenant no es editable por app_user (solo columnas permitidas)', async () => {
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const plan = await attempt(tx, `update public.tenants set plan = 'premium'`)
      expect(plan.ok ? 'ok' : plan.code).toBe('42501')
      const name = await attempt(tx, `update public.tenants set name = 'Andina Propiedades S.A.S.'`)
      expect(name.ok && name.count).toBe(1)
    })
  })

  it('dashboard_chat_messages: cada usuario ve solo su historial', async () => {
    await asTenant(c.app, agent(), async (tx) => {
      const [row] = await tx`select count(*)::int as n from public.dashboard_chat_messages`
      expect(row?.n).toBe(0)
      const forged = await attempt(
        tx,
        `insert into public.dashboard_chat_messages (tenant_id, user_id, role, content) values ($1, $2, 'user', 'x')`,
        [A().tenantId, A().userId],
      )
      expect(forged.ok ? 'ok' : forged.code).toBe('42501')
    })
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const [row] = await tx`select count(*)::int as n from public.dashboard_chat_messages`
      expect(row?.n).toBe(2)
    })
  })

  it('usuarios: un agente edita su perfil pero no su rol ni otros usuarios', async () => {
    await asTenant(c.app, agent(), async (tx) => {
      const own = await attempt(
        tx,
        `update public.users set full_name = 'Santiago M.' where id = $1`,
        [agent().userId],
      )
      expect(own.ok && own.count).toBe(1)
      const role = await attempt(tx, `update public.users set role = 'admin' where id = $1`, [
        agent().userId,
      ])
      expect(role.ok ? 'ok' : role.code).toBe('42501')
      const other = await attempt(tx, `update public.users set full_name = 'x' where id = $1`, [
        A().userId,
      ])
      expect(other.ok && other.count).toBe(0)
    })
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const r = await attempt(tx, `update public.users set role = 'read_only' where id = $1`, [
        agent().userId,
      ])
      expect(r.ok && r.count).toBe(1)
    })
  })
})

describe('estructura de seguridad', () => {
  it('RLS habilitada en todas las tablas y forzada en las de tenant', async () => {
    const rows = await c.admin<{ relname: string; rls: boolean; forced: boolean }[]>`
      select relname, relrowsecurity as rls, relforcerowsecurity as forced
      from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`
    for (const r of rows) {
      expect(r.rls, r.relname).toBe(true)
      // Escritas solo por funciones SECURITY DEFINER del dueño (contadores, cuotas y cadena
      // de hash de la auditoría) o por la CLI del servidor con el rol dueño (superadministradores
      // de la plataforma): RLS habilitada pero no forzada.
      const ownerWritten = [
        'tenant_counters',
        'tenant_usage',
        'audit_chain_heads',
        'platform_admins',
      ]
      if (!ownerWritten.includes(r.relname)) {
        expect(r.forced, r.relname).toBe(true)
      }
    }
  })

  it('ninguna política aplica a PUBLIC (todas con TO <rol>)', async () => {
    const rows =
      await c.admin`select tablename, policyname from pg_policies where 'public' = any(roles)`
    expect(rows).toEqual([])
  })

  it('toda tabla con updated_at tiene el trigger set_updated_at', async () => {
    const rows = await c.admin`
      select c.table_schema || '.' || c.table_name as t
      from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
      where c.column_name = 'updated_at' and c.table_schema in ('public', 'auth') and tb.table_type = 'BASE TABLE'
        and not exists (
          select 1 from pg_trigger g
          where g.tgrelid = (quote_ident(c.table_schema) || '.' || quote_ident(c.table_name))::regclass
            and g.tgname = 'set_updated_at')`
    expect(rows).toEqual([])
  })

  it('set_config solo lo ejecutan los roles que fijan el contexto', async () => {
    const [r] = await c.admin`
      select has_function_privilege('app_user', 'pg_catalog.set_config(text,text,boolean)', 'execute') as app_user,
             has_function_privilege('app_report', 'pg_catalog.set_config(text,text,boolean)', 'execute') as app_report,
             has_function_privilege('app_public', 'pg_catalog.set_config(text,text,boolean)', 'execute') as app_public`
    expect(r).toEqual({ app_user: true, app_report: false, app_public: false })
  })

  it('no existen funciones heredadas inseguras de v1', async () => {
    const rows = await c.admin`
      select proname from pg_proc
      where pronamespace = 'public'::regnamespace
        and proname in ('execute_dashboard_query', 'register_tenant_and_user', 'get_auth_uid_by_email',
                        'get_user_tenant_id', 'is_admin', 'is_tenant_member')`
    expect(rows).toEqual([])
  })
})
