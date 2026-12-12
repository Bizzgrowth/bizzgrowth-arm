import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Clients, connect, seed, type TxSql } from '../support/db/helpers'

/*
 * la migración 0430 retira las claves de Google AI y OpenAI por inmobiliaria. Borra las filas
 * guardadas de esos tipos (sin uso), deja intactas las demás integraciones, restaura FORCE y el CHECK ya no admite los tipos retirados.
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

describe('Claves de IA por inmobiliaria (0430)', () => {
  it('borra google_ai/openai, conserva el resto, deja FORCE y estrecha el CHECK', async () => {
    const tenant = seed.tenant('andina')
    await asOwner(async (tx) => {
      await tx`alter table public.integration_settings drop constraint integration_settings_kind_check`
      await tx`alter table public.integration_settings no force row level security`
      await tx`delete from public.integration_settings where tenant_id = ${tenant}`
      for (const kind of ['google_ai', 'openai', 'stripe']) {
        await tx`insert into public.integration_settings (tenant_id, kind, enabled, secrets_encrypted)
          values (${tenant}, ${kind}, true, 'cifrado')`
      }
      await tx`alter table public.integration_settings force row level security`
      // Se repone el CHECK ANTERIOR (con los tipos de IA) para que la migración parta de su estado.
      await tx`alter table public.integration_settings add constraint integration_settings_kind_check
        check (kind in ('wasi', 'notion', 'stripe', 'email', 'google_ai', 'openai', 'twilio', 'meta_app'))`

      for (const s of statements('0430_retirar_claves_ia.sql')) await tx.unsafe(s)

      const [forced] = await tx<{ relforcerowsecurity: boolean }[]>`
        select relforcerowsecurity from pg_class
         where relnamespace = 'public'::regnamespace and relname = 'integration_settings'`
      expect(forced?.relforcerowsecurity).toBe(true)

      await tx`alter table public.integration_settings no force row level security`
      const left = await tx<{ kind: string }[]>`
        select kind from public.integration_settings where tenant_id = ${tenant}`
      expect(left.map((r) => r.kind)).toEqual(['stripe'])
      await tx`alter table public.integration_settings force row level security`

      await tx`alter table public.integration_settings no force row level security`
      await expect(
        tx`insert into public.integration_settings (tenant_id, kind) values (${tenant}, 'openai')`,
      ).rejects.toThrow(/integration_settings_kind_check/)
    })
  })
})
