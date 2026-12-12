import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  A,
  asTenant,
  attempt,
  B,
  type Clients,
  connect,
  seed,
  type TxSql,
} from '../support/db/helpers'

/*
 * (migraciones 0325/0326): "un cupo, una cita" en la base (EXCLUDE por asesor y por inmueble
 * sobre los rangos que llena el trigger), RLS de la agenda de los asesores y relleno de los
 * solapes heredados. Fechas en 2031 (lejos de las citas del seed).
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

const adminA = () => ({ ...A(), role: 'admin' as const })
const agentA = () => ({
  tenantId: A().tenantId,
  userId: seed.user('andina', 'agent'),
  role: 'agent' as const,
})
const readerA = () => ({
  tenantId: A().tenantId,
  userId: seed.user('andina', 'read_only'),
  role: 'read_only' as const,
})

const insertAppt = (
  tx: TxSql,
  at: string,
  o: {
    advisor?: string | null
    property?: string | null
    status?: string
    buffer?: number
    lead?: string
  } = {},
) =>
  attempt(
    tx,
    `insert into public.appointments (tenant_id, lead_id, property_id, assigned_to, scheduled_at, status, buffer_minutes)
     values ($1, $2, $3, $4, $5, $6, $7) returning id, lower(visit_range) as vstart, upper(advisor_range) as aend`,
    [
      A().tenantId,
      o.lead ?? seed.lead('andina', 'new'),
      o.property ?? null,
      o.advisor === undefined ? seed.user('andina', 'agent') : o.advisor,
      at,
      o.status ?? 'scheduled',
      o.buffer ?? 15,
    ],
  )

describe('un cupo, una cita (EXCLUDE)', () => {
  it('mismo asesor: se cruza → 23P01; el margen cuenta; NULL, canceladas y otro asesor no chocan', async () => {
    await asTenant(c.app, adminA(), async (tx) => {
      const first = await insertAppt(tx, '2031-03-10T10:00:00-05:00')
      expect(first.ok).toBe(true)
      if (first.ok) {
        // El trigger llena los rangos: visita 10:00–11:00, asesor hasta 11:15 (margen 15).
        expect(new Date(String(first.rows[0]?.aend)).toISOString()).toBe('2031-03-10T16:15:00.000Z')
      }
      const clash = await insertAppt(tx, '2031-03-10T11:00:00-05:00')
      expect(clash).toMatchObject({ ok: false, code: '23P01' })
      expect((await insertAppt(tx, '2031-03-10T11:15:00-05:00')).ok).toBe(true)
      expect((await insertAppt(tx, '2031-03-10T10:30:00-05:00', { advisor: null })).ok).toBe(true)
      expect((await insertAppt(tx, '2031-03-10T10:30:00-05:00', { status: 'cancelled' })).ok).toBe(
        true,
      )
      expect(
        (
          await insertAppt(tx, '2031-03-10T10:30:00-05:00', {
            advisor: seed.user('andina', 'admin'),
          })
        ).ok,
      ).toBe(true)
    })
  })

  it('mismo inmueble con otro asesor → 23P01; el rango no se puede escribir a mano', async () => {
    await asTenant(c.app, adminA(), async (tx) => {
      const [p] = await tx<{ id: string }[]>`select id from public.properties limit 1`
      const prop = p?.id ?? ''
      expect((await insertAppt(tx, '2031-03-11T10:00:00-05:00', { property: prop })).ok).toBe(true)
      expect(
        await insertAppt(tx, '2031-03-11T10:30:00-05:00', {
          property: prop,
          advisor: seed.user('andina', 'admin'),
        }),
      ).toMatchObject({ ok: false, code: '23P01' })
      const forged = await attempt(
        tx,
        // Solo la cita de 2031 de esta prueba: otras pruebas pueden dejar citas en el mismo inmueble.
        `update public.appointments set visit_range = tstzrange('2000-01-01', '2000-01-02')
         where property_id = $1 and scheduled_at >= '2031-01-01' returning lower(visit_range) as v`,
        [prop],
      )
      expect(forged.ok && new Date(String(forged.rows[0]?.v)).getUTCFullYear()).toBe(2031)
    })
  })

  it('dos solicitudes simultáneas al mismo cupo: una entra y la otra recibe 23P01', async () => {
    const lead = seed.lead('andina', 'new')
    const advisor = seed.user('andina', 'agent')
    const at = '2031-03-12T10:00:00-05:00'
    const insert = () =>
      c.admin.begin(async (tx) => {
        await tx`select pg_sleep(0.05)`
        return tx`insert into public.appointments (tenant_id, lead_id, assigned_to, scheduled_at, status)
          values (${A().tenantId}, ${lead}, ${advisor}, ${at}, 'scheduled') returning id`
      })
    const results = await Promise.allSettled([insert(), insert()])
    try {
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
      // 23P01, o 40P01 si los dos chequeos del EXCLUDE se esperan mutuamente (la API trata
      // ambos como "cupo ocupado": `isSlotConflict`).
      expect(['23P01', '40P01']).toContain((failed.reason as { code?: string }).code)
    } finally {
      await c.admin`delete from public.appointments where tenant_id = ${A().tenantId} and scheduled_at = ${at}`
    }
  })
})

describe('agenda de los asesores (RLS)', () => {
  const slot = (tx: TxSql, userId: string, tenantId = A().tenantId) =>
    attempt(
      tx,
      `insert into public.advisor_availability (tenant_id, user_id, day_of_week, start_time, end_time)
       values ($1, $2, 2, '08:00', '12:00') returning id`,
      [tenantId, userId],
    )

  it('admin: la de cualquiera; asesor: solo la suya; solo lectura: ninguna; todos la leen', async () => {
    await asTenant(c.app, adminA(), async (tx) => {
      expect((await slot(tx, seed.user('andina', 'agent'))).ok).toBe(true)
    })
    await asTenant(c.app, agentA(), async (tx) => {
      expect((await slot(tx, seed.user('andina', 'agent'))).ok).toBe(true)
      expect(await slot(tx, seed.user('andina', 'admin'))).toMatchObject({
        ok: false,
        code: '42501',
      })
      const [n] = await tx<{ n: number }[]>`select count(*)::int as n from public.advisor_blocks`
      expect(n?.n).toBeGreaterThan(0)
    })
    await asTenant(c.app, readerA(), async (tx) => {
      expect(await slot(tx, seed.user('andina', 'read_only'))).toMatchObject({
        ok: false,
        code: '42501',
      })
      const [n] = await tx<
        { n: number }[]
      >`select count(*)::int as n from public.advisor_availability`
      expect(n?.n).toBeGreaterThan(0)
    })
  })

  it('aislamiento: otro tenant no ve ni escribe; un asesor de otra inmobiliaria no entra', async () => {
    await asTenant(c.app, { ...B(), role: 'admin' }, async (tx) => {
      const rows = await tx<{ n: number }[]>`
        select count(*)::int as n from public.advisor_availability where tenant_id = ${A().tenantId}`
      expect(rows[0]?.n).toBe(0)
      // Usuario de A con el tenant de B: el guardián de tenant lo rechaza.
      const cross = await slot(tx, seed.user('andina', 'agent'), B().tenantId)
      expect(cross.ok).toBe(false)
    })
  })
})

describe('relleno de 0326: solapes heredados', () => {
  /** Bloque de datos de 0326: de quitar FORCE a restaurarlo. */
  const backfill = (() => {
    const all = statements('0326_agenda_avisos_security.sql')
    const from = all.findIndex((s) =>
      s.endsWith('ALTER TABLE public.appointments NO FORCE ROW LEVEL SECURITY;'),
    )
    const to = all.indexOf('ALTER TABLE public.appointments FORCE ROW LEVEL SECURITY;')
    return all.slice(from, to + 1)
  })()
  const constraints = statements('0326_agenda_avisos_security.sql').filter((s) =>
    s.includes('EXCLUDE USING gist'),
  )

  it('la más antigua queda aplicada, las demás sin restricción y con escalación (sin cancelar)', async () => {
    expect(backfill.length).toBeGreaterThan(5)
    expect(constraints).toHaveLength(2)
    try {
      await c.owner.begin(async (tx) => {
        await tx`alter table public.appointments drop constraint appointments_advisor_no_overlap`
        await tx`alter table public.appointments drop constraint appointments_property_no_overlap`
        await tx`alter table public.appointments no force row level security`
        const ids: string[] = []
        for (const [lead, at, created] of [
          [seed.lead('andina', 'new'), '2031-04-01T10:00:00-05:00', '2031-01-01T00:00:00Z'],
          [seed.lead('andina', 'qualified'), '2031-04-01T10:30:00-05:00', '2031-01-02T00:00:00Z'],
        ] as const) {
          const [r] = await tx<{ id: string }[]>`
            insert into public.appointments (tenant_id, lead_id, assigned_to, scheduled_at, status, created_at)
            values (${A().tenantId}, ${lead}, ${seed.user('andina', 'agent')}, ${at}, 'scheduled', ${created})
            returning id`
          ids.push(r?.id ?? '')
        }
        await tx`alter table public.appointments force row level security`
        for (const s of backfill) await tx.unsafe(s)
        for (const s of constraints) await tx.unsafe(s)
        // El relleno restaura FORCE: para leer como dueño se quita de nuevo (se revierte todo).
        await tx`alter table public.appointments no force row level security`
        const rows = await tx<{ id: string; slot_enforced: boolean; status: string }[]>`
          select id, slot_enforced, status from public.appointments where id in ${tx(ids)}`
        const byId = new Map(rows.map((r) => [r.id, r]))
        expect(byId.get(ids[0] ?? '')).toMatchObject({ slot_enforced: true, status: 'scheduled' })
        expect(byId.get(ids[1] ?? '')).toMatchObject({ slot_enforced: false, status: 'scheduled' })
        await tx`alter table public.escalations no force row level security`
        const esc = await tx<{ priority: string; reason_detail: string }[]>`
          select priority, reason_detail from public.escalations
          where lead_id = ${seed.lead('andina', 'qualified')} and reason_detail like '%se cruza%'`
        expect(esc).toHaveLength(1)
        expect(esc[0]?.priority).toBe('high')
        expect(esc[0]?.reason_detail).toContain('2031-04-01 10:30')
        throw ROLLBACK
      })
    } catch (err) {
      if (err !== ROLLBACK) throw err
    }
  })
})
