import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  assistantConfigFromLegacy,
  assistantLegacySeedDoc,
  parseAssistantConfig,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../src/db/client'
import {
  A,
  asTenant,
  attempt,
  B,
  type Clients,
  connect,
  type Sql,
  seed,
  type TxSql,
  urls,
} from '../support/db/helpers'

/*
 * base del asistente configurable (migraciones 0280–0282):
 *  - RLS: solo el administrador lee/escribe; asesor, solo lectura y sin contexto: nada;
 *  - versiones INMUTABLES por SQL directo (app_user, app_admin y superusuario);
 *  - el rol del bot (agent de sistema) NO lee las tablas: la función de lectura devuelve solo la
 *    versión publicada de SU inmobiliaria, nunca el borrador; app_report no la ejecuta;
 *  - la siembra de 0282 es idempotente y escribe el mismo documento que la API.
 * Todo en transacciones que se revierten (el seed no cambia).
 */

let c: Clients
let su: Sql
const ROLLBACK = Symbol('rollback')
const dir = join(import.meta.dirname, '../../src/db/migrations')
const statements = (file: string) =>
  readFileSync(join(dir, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)

beforeAll(() => {
  c = connect()
  su = createSqlClient(urls().superuser, { max: 1 })
})
afterAll(async () => {
  await c.close()
  await su.end({ timeout: 5 })
})

async function rolledBack(sql: Sql, fn: (tx: TxSql) => Promise<void>) {
  try {
    await sql.begin(async (tx) => {
      await fn(tx)
      throw ROLLBACK
    })
  } catch (err) {
    if (err !== ROLLBACK) throw err
  }
}

const admin = () => ({ ...A(), role: 'admin' as const })
const bot = (tenantId = A().tenantId) => ({ tenantId, userId: null, role: 'agent' as const })
const TABLES = ['assistant_configs', 'assistant_config_versions']

describe('RLS por rol', () => {
  it('el admin ve solo lo de su inmobiliaria', async () => {
    await asTenant(c.app, admin(), async (tx) => {
      const [r] = await tx<{ n: number; foreign: number }[]>`
        select count(*)::int as n, count(*) filter (where tenant_id <> ${A().tenantId})::int as foreign
        from public.assistant_config_versions`
      expect(r).toEqual({ n: 2, foreign: 0 })
    })
  })

  it.each([
    ['asesor', { ...A(), userId: seed.user('andina', 'agent'), role: 'agent' as const }],
    [
      'solo lectura',
      { ...A(), userId: seed.user('andina', 'read_only'), role: 'read_only' as const },
    ],
    ['bot (agent sin usuario)', bot()],
  ])('%s: no lee, no crea y no cambia nada', async (_, ctx) => {
    await asTenant(c.app, ctx, async (tx) => {
      for (const t of TABLES) {
        const read = await attempt(tx, `select count(*)::int as n from public.${t}`)
        expect(read.ok ? read.rows[0]?.n : 0, t).toBe(0)
        const upd = await attempt(tx, `update public.${t} set tenant_id = tenant_id`)
        expect(upd.ok ? upd.count : 0, t).toBe(0)
      }
      const ins = await attempt(
        tx,
        `insert into public.assistant_configs (tenant_id, draft) values ($1, '{}'::jsonb)`,
        [A().tenantId],
      )
      expect(ins.ok ? 'ok' : ins.code).toBe('42501')
    })
  })
})

describe('versiones inmutables (SQL directo)', () => {
  const v2 = () =>
    `select id from public.assistant_config_versions where tenant_id = '${A().tenantId}' and number = 2`

  it('app_user (admin): ni UPDATE ni DELETE', async () => {
    await asTenant(c.app, admin(), async (tx) => {
      const upd = await attempt(
        tx,
        `update public.assistant_config_versions set note = 'otra nota'`,
      )
      expect(upd.ok ? 'ok' : upd.code).toBe('42501')
      const del = await attempt(tx, `delete from public.assistant_config_versions`)
      expect(del.ok ? 'ok' : del.code).toBe('42501')
    })
  })

  it('app_admin: ni UPDATE ni DELETE ni TRUNCATE (solo SELECT e INSERT)', async () => {
    await rolledBack(c.admin, async (tx) => {
      for (const q of [
        `update public.assistant_config_versions set note = 'otra nota' where id in (${v2()})`,
        `delete from public.assistant_config_versions where id in (${v2()})`,
        'truncate public.assistant_config_versions cascade',
      ]) {
        const r = await attempt(tx, q)
        expect(r.ok ? 'ok' : r.code, q).toBe('42501')
      }
    })
  })

  it('ni el superusuario: el trigger rechaza UPDATE, DELETE y TRUNCATE', async () => {
    await rolledBack(su, async (tx) => {
      for (const q of [
        `update public.assistant_config_versions set config = '{}'::jsonb where id in (${v2()})`,
        `delete from public.assistant_config_versions where id in (${v2()})`,
        'truncate public.assistant_config_versions cascade',
      ]) {
        const r = await attempt(tx, q)
        expect(r.ok ? 'ok' : r.code, q).toBe('42501')
        if (!r.ok) expect(r.message).toContain('solo inserción')
      }
    })
  })

  it('excepciones de cascada: borrar al autor deja created_by en NULL y borrar el tenant borra todo', async () => {
    await rolledBack(su, async (tx) => {
      const author = seed.user('andina', 'admin')
      await tx`update public.assistant_configs set draft_updated_by = null where tenant_id = ${A().tenantId}`
      await tx`delete from public.users where id = ${author}`
      const [v] = await tx<{ created_by: string | null; note: string }[]>`
        select created_by, note from public.assistant_config_versions
        where tenant_id = ${A().tenantId} and number = 2`
      expect(v).toEqual({ created_by: null, note: 'Visitas de 45 minutos' })
      await tx`delete from public.tenants where id = ${B().tenantId}`
      const [n] = await tx<{ n: number }[]>`
        select count(*)::int as n from public.assistant_config_versions where tenant_id = ${B().tenantId}`
      expect(n?.n).toBe(0)
    })
  })
})

describe('lectura del pipeline: assistant_runtime_config()', () => {
  it('el bot lee SOLO la versión publicada de su inmobiliaria', async () => {
    for (const tenant of [A().tenantId, B().tenantId]) {
      await asTenant(c.app, bot(tenant), async (tx) => {
        const rows = await tx<{ version_id: string; number: number; config: unknown }[]>`
          select version_id, number, config from public.assistant_runtime_config()`
        expect(rows).toHaveLength(1)
        expect(rows[0]?.number).toBe(2)
        const [own] = await su<{ id: string }[]>`
          select published_version_id as id from public.assistant_configs where tenant_id = ${tenant}`
        expect(rows[0]?.version_id).toBe(own?.id)
        const [ptr] = await tx<
          { id: string }[]
        >`select public.assistant_published_version_id() as id`
        expect(ptr?.id).toBe(own?.id)
      })
    }
  })

  it('con un borrador distinto en la misma transacción, la función sigue devolviendo la publicada', async () => {
    await rolledBack(c.app, async (tx) => {
      await tx`select set_config('app.tenant_id', ${A().tenantId}, true), set_config('app.user_id', ${A().userId}, true), set_config('app.role', 'admin', true)`
      await tx`update public.assistant_configs set draft = '{"schema_version":1,"nodes":{"memory":{"depth":"wide"}}}'::jsonb`
      await tx`select set_config('app.user_id', '', true), set_config('app.role', 'agent', true)`
      const [row] = await tx<{ config: { nodes?: { memory?: unknown } } }[]>`
        select config from public.assistant_runtime_config()`
      expect(parseAssistantConfig(row?.config).config.nodes.memory.depth).toBe('normal')
    })
  })

  it('sin contexto no devuelve nada y app_report no puede ejecutarla', async () => {
    await asTenant(c.app, null, async (tx) => {
      const rows = await tx`select * from public.assistant_runtime_config()`
      expect(rows).toHaveLength(0)
    })
    await asTenant(c.app, admin(), async (tx) => {
      await tx`set local role app_report`
      const r = await attempt(tx, 'select * from public.assistant_runtime_config()')
      expect(r.ok ? 'ok' : r.code).toBe('42501')
    })
  })
})

describe('siembra 0282 (configuración anterior → v1 publicada)', () => {
  it('crea la v1 y el borrador de quien no tiene, con el documento de la API; idempotente', async () => {
    await rolledBack(c.owner, async (tx) => {
      const id = '00000000-0000-4000-8000-0000000a5150'
      await tx`alter table public.tenants no force row level security`
      await tx`alter table public.tenant_automations no force row level security`
      await tx`insert into public.tenants (id, name, slug, bot_prompt, settings)
        values (${id}, 'Siembra', 'siembra-asistente', 'Somos Siembra.', '{"bot_greeting":"Hola"}'::jsonb)`
      await tx`insert into public.tenant_automations (tenant_id, type, enabled, config)
        values (${id}, 'reminders', false, '{"remind_24h": false}'::jsonb)`
      for (const s of statements('0282_asistente_configurable_siembra.sql')) await tx.unsafe(s)
      for (const s of statements('0282_asistente_configurable_siembra.sql')) await tx.unsafe(s)

      await tx`alter table public.assistant_configs no force row level security`
      await tx`alter table public.assistant_config_versions no force row level security`
      const versions = await tx<
        {
          tenant_id: string
          number: number
          schema_version: number
          source: string
          config: unknown
        }[]
      >`
        select tenant_id, number, schema_version, source, config from public.assistant_config_versions
        where tenant_id in (${id}, ${A().tenantId}) order by tenant_id, number`
      const own = versions.filter((v) => v.tenant_id === id)
      expect(own.map((v) => [v.number, v.schema_version, v.source])).toEqual([[1, 0, 'seed']])
      // Quien ya tenía configuración no cambia (Andina sigue con sus 2 versiones).
      expect(versions.filter((v) => v.tenant_id === A().tenantId)).toHaveLength(2)
      const legacy = {
        botPrompt: 'Somos Siembra.',
        botGreeting: 'Hola',
        reminders: { enabled: false, config: { remind_24h: false } },
      }
      expect(own[0]?.config).toEqual(assistantLegacySeedDoc(legacy))
      expect(parseAssistantConfig(own[0]?.config)).toEqual(assistantConfigFromLegacy(legacy))
      const [cfg] = await tx<{ published: string; base: string; draft: unknown; rev: number }[]>`
        select v.id = c.published_version_id as published, v.id = c.draft_base_version_id as base,
               c.draft, c.draft_revision as rev
        from public.assistant_configs c join public.assistant_config_versions v on v.tenant_id = c.tenant_id
        where c.tenant_id = ${id}`
      expect(cfg).toEqual({ published: true, base: true, draft: own[0]?.config, rev: 0 })

      const force = await tx<{ relname: string; f: boolean }[]>`
        select relname, relforcerowsecurity as f from pg_class
        where oid in ('public.tenants'::regclass, 'public.tenant_automations'::regclass)`
      expect(force.every((r) => r.f)).toBe(true)
    })
  })
})
