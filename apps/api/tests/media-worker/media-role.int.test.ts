import { PgBoss } from 'pg-boss'
import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb } from '../../src/db/client'
import { pgErrorOf } from '../../src/db/ops/pg-error'
import { MEDIA_JOB_NAMES } from '../../src/integrations/runtime'
import { buildTestApp, type TestApp } from '../../src/integrations/testing'
import { startJobs } from '../../src/jobs/index'
import { MEDIA_DB_ROLE } from '../../src/jobs/media-access'
import { serveHealth, startMediaHeartbeat } from '../../src/media-worker/health'
import { A, B, urls } from '../support/db/helpers'

// Rol `app_media` del servicio de multimedia (SEC-14; migración 0130 + src/jobs/media-access).
// Se prueba con el superusuario haciendo `SET LOCAL ROLE app_media` (no hace falta contraseña) y,
// si DATABASE_MEDIA_URL está definida, con un pg-boss real conectado como app_media.

let t: TestApp
let jobs: { stop: () => Promise<void> }

beforeAll(async () => {
  t = await buildTestApp()
  // Crea el esquema de pg-boss (como app_admin), las colas y los permisos de app_media.
  jobs = await startJobs(t.deps)
}, 60_000)

afterAll(async () => {
  await jobs?.stop()
  await t?.close()
})

type Outcome = { ok: true; rows: Record<string, unknown>[] } | { ok: false; code: string }

/** Ejecuta `query` como app_media dentro de una transacción que siempre se revierte. */
async function asMedia(query: string): Promise<Outcome> {
  let out: Outcome = { ok: false, code: 'sin-resultado' }
  try {
    await t.su.begin(async (tx) => {
      await tx.unsafe(`set local role ${MEDIA_DB_ROLE}`)
      try {
        const rows = await tx.unsafe(query)
        out = { ok: true, rows: [...rows] as Record<string, unknown>[] }
      } catch (err) {
        out = { ok: false, code: pgErrorOf(err)?.code ?? 'desconocido' }
      }
      throw new Error('rollback')
    })
  } catch {
    // siempre se revierte
  }
  return out
}

describe('rol app_media (servicio de multimedia)', () => {
  it('no salta RLS, no es superusuario ni hereda permisos de otros roles', async () => {
    const [role] = await t.su<{ rolbypassrls: boolean; rolsuper: boolean; rolinherit: boolean }[]>`
      select rolbypassrls, rolsuper, rolinherit from pg_roles where rolname = ${MEDIA_DB_ROLE}`
    expect(role).toEqual({ rolbypassrls: false, rolsuper: false, rolinherit: false })
    const [member] = await t.su<{ n: number }[]>`
      select count(*)::int as n from pg_auth_members m join pg_roles r on r.oid = m.roleid
      join pg_roles u on u.oid = m.member where u.rolname = ${MEDIA_DB_ROLE}`
    expect(member?.n).toBe(0)
  })

  it('NO puede leer tablas ajenas a multimedia (usuarios, leads, auth, credenciales…)', async () => {
    for (const q of [
      'select * from users limit 1',
      'select * from leads limit 1',
      'select * from conversations limit 1',
      'select * from messages limit 1',
      'select * from tenants limit 1',
      'select * from api_keys limit 1',
      'select * from whatsapp_channels limit 1',
      'select * from integration_settings limit 1',
      'select * from audit_log limit 1',
      'select * from outbox_events limit 1',
      'select * from auth."user" limit 1',
      'select title, price, address from properties limit 1',
      'select * from properties limit 1',
    ]) {
      const r = await asMedia(q)
      expect(r.ok ? 'ok' : r.code, q).toBe('42501')
    }
  })

  it('no puede fijar el contexto de tenant ni borrar multimedia', async () => {
    const set = await asMedia(`select set_config('app.tenant_id', '${A().tenantId}', true)`)
    expect(set.ok ? 'ok' : set.code).toBe('42501')
    const del = await asMedia('delete from property_media')
    expect(del.ok ? 'ok' : del.code).toBe('42501')
  })

  it('lee las fotos heredadas de las propiedades y gestiona property_media de todos los tenants', async () => {
    const props = await asMedia(
      'select tenant_id, count(*)::int as n from properties group by tenant_id order by 1',
    )
    expect(props.ok).toBe(true)
    const tenants = props.ok ? props.rows.map((r) => r.tenant_id) : []
    expect(tenants).toEqual(expect.arrayContaining([A().tenantId, B().tenantId]))

    const ins = await asMedia(`
      insert into property_media (tenant_id, kind, status, url, storage_key, mime_type, size_bytes)
      values ('${B().tenantId}', 'image', 'processing', '/media/x.webp', '${B().tenantId}/x', 'image/webp', 1)
      returning id`)
    expect(ins.ok).toBe(true)
    const upd = await asMedia(
      `update property_media set progress = 50 where tenant_id = '${A().tenantId}' returning id`,
    )
    expect(upd.ok).toBe(true)
  })

  it('En contact_avatars solo ve y cambia estado y claves de la foto (nada del lead)', async () => {
    const read = await asMedia(
      'select id, tenant_id, lead_id, status, source_hash, source_key, thumb_key, full_key from contact_avatars',
    )
    expect(read.ok).toBe(true)
    const upd = await asMedia(
      `update contact_avatars set status = 'ready', thumb_key = 'x', full_key = 'y', source_key = null
       where tenant_id = '${A().tenantId}' returning id`,
    )
    expect(upd.ok).toBe(true)
    for (const q of [
      'select checked_at from contact_avatars',
      'select requested_at from contact_avatars',
      `update contact_avatars set lead_id = lead_id`,
      `update contact_avatars set checked_at = now()`,
      `insert into contact_avatars (tenant_id, lead_id) values ('${A().tenantId}', gen_random_uuid())`,
      'delete from contact_avatars',
      'select c.phone from contact_avatars a join leads c on c.id = a.lead_id',
    ]) {
      const r = await asMedia(q)
      expect(r.ok ? 'ok' : r.code, q).toBe('42501')
    }
    // Sus colas: también la de fotos de perfil.
    const queued = await asMedia(
      `insert into pgboss.job (name, data) values ('${MEDIA_JOB_NAMES.avatar}', '{}') returning id`,
    )
    expect(queued.ok).toBe(true)
  })

  it('en pg-boss solo ve los trabajos de las colas de multimedia', async () => {
    await t.admin`insert into pgboss.job (name, data) values ('whatsapp-inbound', '{"texto":"privado"}')`
    await t.admin`insert into pgboss.job (name, data) values (${MEDIA_JOB_NAMES.image}, '{}')`
    try {
      // Por la tabla madre y por la partición compartida que pg-boss consulta directamente.
      for (const table of ['job', 'job_common']) {
        const seen = await asMedia(`select distinct name from pgboss.${table} order by 1`)
        expect(seen.ok, table).toBe(true)
        const names = seen.ok ? seen.rows.map((r) => String(r.name)) : []
        expect(names, table).toContain(MEDIA_JOB_NAMES.image)
        for (const n of names) expect(n.startsWith('media-'), `${table}: ${n}`).toBe(true)
      }
      // Escribir en una cola ajena tampoco.
      const foreign = await asMedia(
        `insert into pgboss.job (name, data) values ('whatsapp-reply', '{}')`,
      )
      expect(foreign.ok ? 'ok' : foreign.code).toBe('42501')
      // Ni estadísticas, ni avisos, ni configuración de colas.
      for (const q of [
        'select count(*) from pgboss.queue_stats',
        'select count(*) from pgboss.warning',
        `update pgboss.queue set retry_limit = 0 where name = '${MEDIA_JOB_NAMES.image}'`,
      ]) {
        const r = await asMedia(q)
        expect(r.ok ? 'ok' : r.code, q).toBe('42501')
      }
    } finally {
      await t.admin`delete from pgboss.job where name in ('whatsapp-inbound', ${MEDIA_JOB_NAMES.image}) and data in ('{"texto":"privado"}'::jsonb, '{}'::jsonb) and state = 'created'`
    }
  })
})

describe('servicio media con su rol (pg-boss real)', () => {
  const mediaUrl = urls().media

  it.skipIf(!mediaUrl)(
    'consume una cola de multimedia, responde salud real y la pierde al cortar la base',
    async () => {
      const boss = new PgBoss({
        connectionString: mediaUrl as string,
        schema: 'pgboss',
        createSchema: false,
        migrate: false,
        supervise: false,
        schedule: false,
        max: 2,
      })
      const errors: unknown[] = []
      boss.on('error', (err: unknown) => errors.push(err))
      const db = createDb(mediaUrl as string, { max: 1 })
      await boss.start()
      const received: unknown[] = []
      await boss.work(MEDIA_JOB_NAMES.variants, { pollingIntervalSeconds: 0.5 }, async (batch) => {
        for (const j of batch) received.push(j.data)
      })
      // Como hace el relleno: registra su cron y encola en sus propias colas.
      await boss.schedule(MEDIA_JOB_NAMES.backfill, '30 4 * * *', {}, { tz: 'UTC' })
      // La API (app_admin) encola; media (app_media) lo recibe.
      await t.deps.integrations.queue.send(MEDIA_JOB_NAMES.variants, { prueba: 1 })

      const heartbeat = startMediaHeartbeat({
        db,
        boss,
        logger: pino({ level: 'silent' }),
        intervalMs: 60_000,
      })
      const server = serveHealth(heartbeat, 0)
      try {
        for (let i = 0; i < 50 && received.length === 0; i++)
          await new Promise((r) => setTimeout(r, 200))
        expect(received).toEqual([{ prueba: 1 }])
        expect(await heartbeat.beat()).toBe('ok')
        const address = server.address()
        const port = typeof address === 'object' && address ? address.port : 0
        const res = await fetch(`http://127.0.0.1:${port}/health`)
        expect(res.status).toBe(200)

        // Sin base (pool cerrado = conexión perdida): el latido falla y /health responde 503.
        await db.close()
        expect(await heartbeat.beat()).toBe('error')
        const down = await fetch(`http://127.0.0.1:${port}/health`)
        expect(down.status).toBe(503)
        expect(errors).toEqual([])
      } finally {
        heartbeat.stop()
        server.close()
        await boss.stop({ graceful: false })
        await t.admin`delete from pgboss.schedule where name = ${MEDIA_JOB_NAMES.backfill}`
      }
    },
    60_000,
  )
})
