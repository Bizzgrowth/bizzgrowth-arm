import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { B, type Clients, connect, seed, type TxSql } from '../support/db/helpers'

/*
 * El relleno de la migración 0165 (WhatsApp de contacto = teléfono del primer administrador
 * activo) no hacía nada: las migraciones corren como `inmo_owner` y `tenants`/`users` tienen RLS
 * FORZADA sin políticas para el dueño, así que el UPDATE no veía ninguna fila. La migración
 * 0252 lo repite quitando FORCE solo dentro de su transacción.
 *
 * Todo corre como inmo_owner en UNA transacción que se revierte (el seed no cambia).
 */

let c: Clients
const ROLLBACK = Symbol('rollback')
const dir = join(import.meta.dirname, '../../src/db/migrations')
const statements = (file: string) =>
  readFileSync(join(dir, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)
/** El UPDATE de relleno de 0165, tal cual. */
const update0165 = statements('0165_contacto_publico.sql').find((s) =>
  s.includes('UPDATE public.tenants'),
)

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

/** Como inmo_owner, en una transacción que siempre se revierte. */
async function asOwner(fn: (tx: TxSql) => Promise<void>) {
  try {
    await c.owner.begin(async (tx) => {
      await fn(tx)
      throw ROLLBACK
    })
  } catch (err) {
    if (err !== ROLLBACK) throw err
  }
}

/**
 * Escenario: Caribe sin contacto público y con su admin activo con teléfono E.164 (lo que el
 * relleno debe completar); Andina con un WhatsApp propio (no se toca). Se prepara sin FORCE.
 */
async function scenario(tx: TxSql) {
  await tx`alter table public.tenants no force row level security`
  await tx`alter table public.users no force row level security`
  await tx`update public.tenants set public_settings = coalesce(public_settings, '{}'::jsonb) - 'whatsapp_contact' - 'contact_phone'
    where id = ${seed.tenant('caribe')}`
  await tx`update public.users set phone = '+573001234567', is_active = true where id = ${B().userId}`
  await tx`update public.tenants set public_settings = coalesce(public_settings, '{}'::jsonb) || '{"whatsapp_contact": "+573110000000"}'::jsonb
    where id = ${seed.tenant('andina')}`
  await tx`alter table public.users force row level security`
  await tx`alter table public.tenants force row level security`
}

async function contacts(tx: TxSql) {
  await tx`alter table public.tenants no force row level security`
  const rows = await tx<{ id: string; w: string | null }[]>`
    select id, public_settings ->> 'whatsapp_contact' as w from public.tenants
    where id in (${seed.tenant('andina')}, ${seed.tenant('caribe')})`
  await tx`alter table public.tenants force row level security`
  return Object.fromEntries(
    rows.map((r) => [r.id === seed.tenant('caribe') ? 'caribe' : 'andina', r.w]),
  )
}

describe('Relleno del contacto público (0165 → 0252)', () => {
  it('causa: como inmo_owner, con FORCE RLS, tenants no muestra filas', async () => {
    // Desde 0497 inmo_owner tiene una política de SOLO LECTURA sobre `users` para calcular
    // quién es del equipo (`team_contact_keys`): ya no sirve de ejemplo. `tenants` sigue sin filas,
    // que es la causa de que el UPDATE de 0165 no rellenara nada.
    await asOwner(async (tx) => {
      const [r] = await tx<{ t: number }[]>`select count(*)::int as t from public.tenants`
      expect(r).toEqual({ t: 0 })
    })
  })

  it('el UPDATE original de 0165 no rellena nada (0 filas) aunque haya a quién rellenar', async () => {
    expect(update0165).toBeDefined()
    await asOwner(async (tx) => {
      await scenario(tx)
      const res = await tx.unsafe(update0165 ?? '')
      expect(res.count).toBe(0)
      expect((await contacts(tx)).caribe).toBeNull()
    })
  })

  it('0252 rellena con el teléfono del primer admin activo, no toca a quien ya tiene y restaura FORCE', async () => {
    await asOwner(async (tx) => {
      await scenario(tx)
      for (const s of statements('0252_relleno_contacto_publico.sql')) await tx.unsafe(s)
      expect(await contacts(tx)).toEqual({ caribe: '+573001234567', andina: '+573110000000' })
      const force = await tx<{ relname: string; f: boolean }[]>`
        select relname, relforcerowsecurity as f from pg_class
        where oid in ('public.tenants'::regclass, 'public.users'::regclass) order by relname`
      expect(force).toEqual([
        { relname: 'tenants', f: true },
        { relname: 'users', f: true },
      ])
      // Idempotente: una segunda pasada no cambia nada.
      for (const s of statements('0252_relleno_contacto_publico.sql')) await tx.unsafe(s)
      expect((await contacts(tx)).caribe).toBe('+573001234567')
    })
  })
})
