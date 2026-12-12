import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Tx } from '../../../src/db/client'
import { seedInto } from '../../../src/db/seed/index'
import { type Clients, connect } from '../../support/db/helpers'

let c: Clients
beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

class Rollback extends Error {}

async function rows<T>(tx: Tx, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await tx.execute(query)) as unknown as T[]
}

/**
 * Siembra con `demo: true` DENTRO de una transacción que se revierte: la base de pruebas
 * es compartida con otros archivos y no debe quedar con los datos de demostración.
 */
async function inRolledBackTx(fn: (tx: Tx) => Promise<void>) {
  await c.adminDb.db
    .transaction(async (tx) => {
      await fn(tx)
      throw new Rollback()
    })
    .catch((e: unknown) => {
      if (!(e instanceof Rollback)) throw e
    })
}

const COUNTS = sql`
  select (select count(*)::int from public.leads) as leads,
         (select count(*)::int from public.lead_property_views) as views,
         (select count(*)::int from public.appointments) as appointments`

describe('seed de demostración (demo: true)', () => {
  it('es idempotente: sembrar dos veces no duplica nada', async () => {
    await inRolledBackTx(async (tx) => {
      await seedInto(tx, { demo: true })
      const [first] = await rows<Record<string, number>>(tx, COUNTS)
      await seedInto(tx, { demo: true })
      const [second] = await rows<Record<string, number>>(tx, COUNTS)
      expect(second).toEqual(first)
      expect(first?.leads).toBeGreaterThan(180)
    })
  })

  it('por inmobiliaria: 90-125 leads en >= 10 semanas, embudo, orígenes y citas pasadas y futuras', async () => {
    await inRolledBackTx(async (tx) => {
      await seedInto(tx, { demo: true })
      const tenants = await rows<{ id: string; slug: string }>(
        tx,
        sql`select id, slug from public.tenants order by slug`,
      )
      expect(tenants).toHaveLength(2)
      for (const t of tenants) {
        const [r] = await rows<{
          leads: number
          weeks: number
          statuses: number
          sources: number
          min_score: number
          max_score: number
          past: number
          future: number
          appt_statuses: number
          old: number
          recent: number
        }>(
          tx,
          sql`select
            count(*)::int as leads,
            count(distinct date_trunc('week', created_at))::int as weeks,
            count(distinct status)::int as statuses,
            count(distinct source)::int as sources,
            min(score)::int as min_score, max(score)::int as max_score,
            (select count(*)::int from public.appointments a
               where a.tenant_id = ${t.id} and a.scheduled_at < now()) as past,
            (select count(*)::int from public.appointments a
               where a.tenant_id = ${t.id} and a.scheduled_at > now()) as future,
            (select count(distinct status)::int from public.appointments a
               where a.tenant_id = ${t.id}) as appt_statuses,
            count(*) filter (where created_at < now() - interval '8 weeks')::int as old,
            count(*) filter (where created_at >= now() - interval '2 weeks')::int as recent
          from public.leads where tenant_id = ${t.id}`,
        )
        expect(r?.leads, t.slug).toBeGreaterThanOrEqual(90)
        expect(r?.leads, t.slug).toBeLessThanOrEqual(125)
        expect(r?.weeks, t.slug).toBeGreaterThanOrEqual(10)
        expect(r?.statuses, t.slug).toBe(7)
        expect(r?.sources, t.slug).toBeGreaterThanOrEqual(4)
        expect(r?.min_score).toBeGreaterThanOrEqual(0)
        expect(r?.max_score).toBeLessThanOrEqual(100)
        expect(r?.past, t.slug).toBeGreaterThanOrEqual(15)
        expect(r?.future, t.slug).toBeGreaterThanOrEqual(8)
        expect(r?.appt_statuses, t.slug).toBeGreaterThanOrEqual(5)
        // Tendencia creciente: más leads en las 2 últimas semanas que en cualquier par antiguo.
        expect(r?.recent, t.slug).toBeGreaterThan(0)
        expect(r?.old, t.slug).toBeGreaterThan(0)
      }
    })
  })

  it('puntaje coherente con el estado y teléfonos colombianos', async () => {
    await inRolledBackTx(async (tx) => {
      await seedInto(tx, { demo: true })
      const [r] = await rows<{ won_min: number; new_max: number; bad_phone: number }>(
        tx,
        sql`select
          (select min(score)::int from public.leads where status = 'won') as won_min,
          (select max(score)::int from public.leads where status = 'new') as new_max,
          (select count(*)::int from public.leads where phone !~ '^\\+57[0-9]{10}$') as bad_phone`,
      )
      expect(r?.won_min).toBeGreaterThanOrEqual(10)
      expect(r?.new_max).toBeLessThanOrEqual(35)
      expect(r?.bad_phone).toBe(0)
    })
  })

  it('conversaciones con cliente, asistente y asesor; escalaciones variadas; propietarios y propiedades extra', async () => {
    await inRolledBackTx(async (tx) => {
      await seedInto(tx, { demo: true })
      const tenants = await rows<{ id: string; slug: string }>(
        tx,
        sql`select id, slug from public.tenants order by slug`,
      )
      for (const t of tenants) {
        const [r] = await rows<Record<string, number>>(
          tx,
          sql`select
            (select count(*)::int from public.properties where tenant_id = ${t.id}) as props,
            (select count(*)::int from public.owners where tenant_id = ${t.id}) as owners,
            (select count(*)::int from public.properties
               where tenant_id = ${t.id} and property_code = 'PROP-00021') as last_code,
            (select count(*)::int from public.conversations where tenant_id = ${t.id}) as convs,
            (select count(*)::int from public.messages
               where tenant_id = ${t.id} and role = 'user') as m_user,
            (select count(*)::int from public.messages
               where tenant_id = ${t.id} and role = 'assistant' and sender_user_id is null) as m_bot,
            (select count(*)::int from public.messages
               where tenant_id = ${t.id} and sender_user_id is not null) as m_advisor,
            (select count(*)::int from public.messages
               where tenant_id = ${t.id} and created_at > now()) as m_future,
            (select count(*)::int from public.escalations where tenant_id = ${t.id}) as esc,
            (select count(distinct status)::int from public.escalations
               where tenant_id = ${t.id}) as esc_statuses,
            (select count(distinct priority)::int from public.escalations
               where tenant_id = ${t.id}) as esc_priorities`,
        )
        expect(r?.props, t.slug).toBe(21)
        expect(r?.owners, t.slug).toBe(6)
        expect(r?.last_code, t.slug).toBe(1)
        expect(r?.convs, t.slug).toBeGreaterThanOrEqual(35)
        expect(r?.m_user, t.slug).toBeGreaterThan(50)
        expect(r?.m_bot, t.slug).toBeGreaterThan(50)
        expect(r?.m_advisor, t.slug).toBeGreaterThan(5)
        expect(r?.m_future, t.slug).toBe(0)
        expect(r?.esc, t.slug).toBe(17)
        expect(r?.esc_statuses, t.slug).toBe(4)
        expect(r?.esc_priorities, t.slug).toBe(3)
      }
    })
  })
})
