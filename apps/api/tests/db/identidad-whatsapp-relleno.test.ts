import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Clients, connect, seed, type TxSql } from '../support/db/helpers'

/*
 * la migración 0338 saca el `+lid<dígitos>` de `leads.phone` (y de los alias de
 * `lead_merges`) a `whatsapp_lid`, sin tocar `updated_at`, sin tocar los teléfonos reales y
 * restaurando FORCE. Corre como inmo_owner en una transacción que se revierte.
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

interface Row {
  name: string
  phone: string | null
  whatsapp_lid: string | null
  updated_at: Date
}

describe('Relleno de la identidad de WhatsApp (0338)', () => {
  it('pasa el `+lid…` a whatsapp_lid, deja phone NULL, respeta lo demás y es idempotente', async () => {
    const tenant = seed.tenant('andina')
    await asOwner(async (tx) => {
      await tx`alter table public.leads no force row level security`
      await tx`alter table public.lead_merges no force row level security`
      const old = new Date('2026-01-02T03:04:05Z')
      await tx`alter table public.leads disable trigger set_updated_at`
      const [lidLead] = await tx<{ id: string }[]>`
        insert into public.leads (tenant_id, phone, name, source, updated_at)
        values (${tenant}, '+lid15612843692170', 'T118 oculto', 'whatsapp', ${old}) returning id`
      await tx`insert into public.leads (tenant_id, phone, name, source, updated_at)
        values (${tenant}, '+573001230001', 'T118 real', 'whatsapp', ${old})`
      await tx`alter table public.leads enable trigger set_updated_at`
      await tx`insert into public.lead_merges (tenant_id, primary_lead_id, merged_lead_id, channel, phone)
        values (${tenant}, ${lidLead?.id ?? ''}, gen_random_uuid(), 'whatsapp', '+lid99887766554')`
      await tx`alter table public.lead_merges force row level security`
      await tx`alter table public.leads force row level security`

      for (const s of statements('0338_identidad_whatsapp_datos.sql')) await tx.unsafe(s)
      for (const s of statements('0338_identidad_whatsapp_datos.sql')) await tx.unsafe(s)

      await tx`alter table public.leads no force row level security`
      await tx`alter table public.lead_merges no force row level security`
      const rows = await tx<Row[]>`select name, phone, whatsapp_lid, updated_at from public.leads
        where tenant_id = ${tenant} and name like 'T118 %' order by name`
      expect(rows.map(({ name, phone, whatsapp_lid }) => ({ name, phone, whatsapp_lid }))).toEqual([
        { name: 'T118 oculto', phone: null, whatsapp_lid: '15612843692170' },
        { name: 'T118 real', phone: '+573001230001', whatsapp_lid: null },
      ])
      expect(rows.every((r) => r.updated_at.getTime() === old.getTime())).toBe(true)
      const [alias] = await tx<{ phone: string | null; whatsapp_lid: string | null }[]>`
        select phone, whatsapp_lid from public.lead_merges where primary_lead_id = ${lidLead?.id ?? ''}`
      expect(alias).toEqual({ phone: null, whatsapp_lid: '99887766554' })
      await tx`alter table public.lead_merges force row level security`
      await tx`alter table public.leads force row level security`

      const force = await tx<{ relname: string; f: boolean }[]>`
        select relname, relforcerowsecurity as f from pg_class
        where oid in ('public.leads'::regclass, 'public.lead_merges'::regclass) order by relname`
      expect(force).toEqual([
        { relname: 'lead_merges', f: true },
        { relname: 'leads', f: true },
      ])
    })
  })

  it('marca el origen del nombre SIN cambiarlo: perfil, asesor (auditado), portal y alta manual', async () => {
    const tenant = seed.tenant('andina')
    await asOwner(async (tx) => {
      await tx`alter table public.leads no force row level security`
      await tx`alter table public.audit_log no force row level security`
      const rows = await tx<{ id: string; name: string }[]>`
        insert into public.leads (tenant_id, phone, name, source) values
          (${tenant}, '+573001230011', 'T118 Papi Chulo 69', 'whatsapp'),
          (${tenant}, '+573001230012', 'T118 Editado', 'whatsapp'),
          (${tenant}, '+573001230013', 'T118 Portal', 'web'),
          (${tenant}, '+573001230014', 'T118 Manual', 'manual')
        returning id, name`
      const edited = rows.find((r) => r.name === 'T118 Editado')?.id ?? ''
      await tx`insert into public.audit_log (tenant_id, actor_type, action, entity, entity_id, diff)
        values (${tenant}, 'user', 'lead.updated', 'lead', ${edited},
                '{"name": {"from": "x", "to": "T118 Editado"}}'::jsonb)`
      await tx`alter table public.audit_log force row level security`
      await tx`alter table public.leads force row level security`

      for (const s of statements('0338_identidad_whatsapp_datos.sql')) await tx.unsafe(s)

      await tx`alter table public.leads no force row level security`
      const after = await tx<{ name: string; name_source: string; profile_name: string | null }[]>`
        select name, name_source, profile_name from public.leads
        where tenant_id = ${tenant} and name like 'T118 %' order by name`
      expect(after).toEqual([
        { name: 'T118 Editado', name_source: 'agent', profile_name: null },
        { name: 'T118 Manual', name_source: 'agent', profile_name: null },
        { name: 'T118 Papi Chulo 69', name_source: 'profile', profile_name: 'T118 Papi Chulo 69' },
        { name: 'T118 Portal', name_source: 'client', profile_name: null },
      ])
      await tx`alter table public.leads force row level security`
    })
  })

  it('un lead de WhatsApp necesita teléfono, LID o BSUID (CHECK) y el LID es único por inmobiliaria', async () => {
    const tenant = seed.tenant('andina')
    await asOwner(async (tx) => {
      await tx`alter table public.leads no force row level security`
      await expect(
        tx`insert into public.leads (tenant_id, phone, source) values (${tenant}, null, 'whatsapp')`,
      ).rejects.toThrow(/leads_channel_identity_check/)
    })
    await asOwner(async (tx) => {
      await tx`alter table public.leads no force row level security`
      await tx`insert into public.leads (tenant_id, whatsapp_lid, source) values (${tenant}, '1234567', 'whatsapp')`
      await expect(
        tx`insert into public.leads (tenant_id, whatsapp_lid, source) values (${tenant}, '1234567', 'whatsapp')`,
      ).rejects.toThrow(/idx_leads_tenant_whatsapp_lid/)
    })
  })
})
