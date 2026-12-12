import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Clients, connect, seed, type TxSql } from '../support/db/helpers'

/*
 * el tema «Copiloto del equipo» solo vale en grupos. 0484 intentó quitarlo de los celulares
 * sin levantar la RLS FORZADA de `ai_alert_targets` y en producción no tocó ninguna fila; 0485 lo
 * corrige. Se siembran destinos como los de producción y se aplica 0485 (dos veces: idempotente)
 * como inmo_owner en una transacción que se revierte. También se comprueba que 0484 sola NO alcanza
 * (así esta prueba habría detectado el fallo).
 */

let c: Clients
const ROLLBACK = Symbol('rollback')
const dir = join(import.meta.dirname, '../../src/db/migrations')
const statements = (file: string) =>
  readFileSync(join(dir, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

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

type Row = { value: string; kind: string; topics: string[] }

async function sow(tx: TxSql, tenant: string) {
  await tx.unsafe('alter table public.ai_alert_targets no force row level security')
  await tx`insert into public.ai_alert_targets (tenant_id, kind, value, topics) values
    (${tenant}, 'whatsapp', '+573000000101', ${['appointments', 'attention', 'copilot']}),
    (${tenant}, 'whatsapp', '+573000000102', ${['copilot']}),
    (${tenant}, 'group', '120363000000000101@g.us', ${['attention', 'copilot']})`
  await tx.unsafe('alter table public.ai_alert_targets force row level security')
}

const read = (tx: TxSql, tenant: string) =>
  tx<Row[]>`select value, kind, topics from public.ai_alert_targets
    where tenant_id = ${tenant} and value in ('+573000000101', '+573000000102', '120363000000000101@g.us')
    order by value`

describe('Tema copiloto fuera de los celulares (0485)', () => {
  it('0484 sola no ve las filas (RLS forzada): el fallo que corrige 0485', async () => {
    const tenant = seed.tenant('andina')
    await asOwner(async (tx) => {
      await sow(tx, tenant)
      for (const s of statements('0484_copiloto_vinculacion.sql').filter((x) =>
        /^(DELETE FROM|UPDATE) public\.ai_alert_targets/.test(x),
      )) {
        await tx.unsafe(s)
      }
      await tx.unsafe('alter table public.ai_alert_targets no force row level security')
      const rows = await read(tx, tenant)
      expect(rows.find((r) => r.value === '+573000000101')?.topics).toContain('copilot')
    })
  })

  it('quita `copilot` de los celulares, borra los que solo tenían ese tema y respeta los grupos', async () => {
    const tenant = seed.tenant('andina')
    await asOwner(async (tx) => {
      await sow(tx, tenant)
      for (const s of statements('0485_copiloto_temas_celulares.sql')) await tx.unsafe(s)
      for (const s of statements('0485_copiloto_temas_celulares.sql')) await tx.unsafe(s)
      const [forced] = await tx<{ f: boolean }[]>`
        select relforcerowsecurity as f from pg_class
         where relnamespace = 'public'::regnamespace and relname = 'ai_alert_targets'`
      expect(forced?.f).toBe(true)
      await tx.unsafe('alter table public.ai_alert_targets no force row level security')
      const rows = await read(tx, tenant)
      expect(rows).toEqual([
        { value: '120363000000000101@g.us', kind: 'group', topics: ['attention', 'copilot'] },
        { value: '+573000000101', kind: 'whatsapp', topics: ['appointments', 'attention'] },
      ])
    })
  })
})
