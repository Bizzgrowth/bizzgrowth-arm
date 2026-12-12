import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Clients, connect, seed, type TxSql } from '../support/db/helpers'

/*
 * la migración 0410 retira los formularios públicos. Antes de estrechar los CHECK convierte
 * lo que dejó en producción (mensajes `web_form`, trazas `web_form`, avisos `visit_request` y
 * eventos `lead.visit_requested` pendientes) sin fallar y restaurando FORCE. Se reponen los CHECK
 * de 0400, se siembran esas filas y se aplica 0410 (dos veces: idempotente) como inmo_owner en una
 * transacción que se revierte.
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

const TABLES = ['messages', 'assistant_turn_traces', 'notification_logs', 'outbox_events']

describe('Datos de la solicitud web al retirar los formularios (0410)', () => {
  it('convierte mensajes, trazas, avisos y eventos de formularios y vuelve a estrechar los CHECK', async () => {
    const tenant = seed.tenant('andina')
    await asOwner(async (tx) => {
      for (const s of statements('0400_solicitud_visita_web.sql')) await tx.unsafe(s)
      for (const t of TABLES) await tx.unsafe(`alter table public.${t} no force row level security`)
      const [msg] = await tx<{ id: string; conversation_id: string }[]>`
        select id, conversation_id from public.messages where tenant_id = ${tenant} limit 1`
      if (!msg) throw new Error('el seed no tiene mensajes')
      await tx`update public.messages set kind = 'web_form' where id = ${msg.id}`
      await tx`insert into public.assistant_turn_traces (tenant_id, conversation_id, outcome, trigger)
        values (${tenant}, ${msg.conversation_id}, 'replied', 'web_form')`
      const [log] = await tx<{ id: string }[]>`
        insert into public.notification_logs (tenant_id, channel, related_type, related_id, status)
        values (${tenant}, 'evolution_whatsapp', 'visit_request', ${msg.id}, 'sent') returning id`
      await tx`insert into public.outbox_events (tenant_id, type, payload)
        values (${tenant}, 'lead.visit_requested', '{}'::jsonb)`
      await tx`insert into public.outbox_events (tenant_id, type, payload, processed_at)
        values (${tenant}, 'lead.visit_requested', '{"hecho":true}'::jsonb, now())`
      for (const t of TABLES) await tx.unsafe(`alter table public.${t} force row level security`)

      for (const s of statements('0410_retirar_formularios_publicos.sql')) await tx.unsafe(s)
      for (const s of statements('0410_retirar_formularios_publicos.sql')) await tx.unsafe(s)
      const forced = await tx<{ relforcerowsecurity: boolean }[]>`
        select relforcerowsecurity from pg_class
         where relnamespace = 'public'::regnamespace and relname in ${tx(TABLES)}`
      expect(forced.map((r) => r.relforcerowsecurity)).toEqual([true, true, true, true])

      for (const t of TABLES) await tx.unsafe(`alter table public.${t} no force row level security`)
      const [kind] = await tx<{ kind: string }[]>`
        select kind from public.messages where id = ${msg.id}`
      expect(kind?.kind).toBe('text')
      const traces = await tx`
        select 1 from public.assistant_turn_traces where trigger = 'web_form'`
      expect(traces).toHaveLength(0)
      const logs = await tx<Record<string, unknown>[]>`
        select related_type, related_id, status, channel from public.notification_logs
         where id = ${log?.id ?? ''}`
      expect(logs).toEqual([
        { related_type: null, related_id: null, status: 'sent', channel: 'evolution_whatsapp' },
      ])
      const events = await tx<{ dead: boolean; processed: boolean; last_error: string | null }[]>`
        select dead_at is not null as dead, processed_at is not null as processed, last_error
          from public.outbox_events
         where tenant_id = ${tenant} and type = 'lead.visit_requested' order by processed_at nulls first`
      expect(events).toEqual([
        {
          dead: true,
          processed: false,
          last_error: expect.stringMatching(/formulario de la web retirado/),
        },
        // Ya procesado: se deja como estaba.
        { dead: false, processed: true, last_error: null },
      ])

      // Los CHECK ya no admiten los valores retirados (último paso: el error aborta la transacción).
      await expect(
        tx`update public.messages set kind = 'web_form' where id = ${msg.id}`,
      ).rejects.toThrow(/messages_kind_check/)
    })
  })
})
