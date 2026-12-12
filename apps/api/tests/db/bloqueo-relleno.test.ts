import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Clients, connect, seed, type TxSql } from '../support/db/helpers'

/*
 * relleno de la migración 0294 (lo que el filtro ya ocultó por contenido adulto de alta
 * confianza pasa a impedir publicar su propiedad) y hallazgo de paso: los UPDATE de multimedia de
 * 0291 no tocaban ninguna fila porque `property_media` tiene RLS FORZADA y el dueño solo tiene
 * política de SELECT (0221). 0294 quita FORCE solo dentro de su transacción (como 0252).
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

/** Paso 6 de 0291, tal cual (lo oculto sin alerta → alerta). */
const step6of0291 = statements('0291_moderacion_posterior.sql').find(
  (s) =>
    s.includes('UPDATE "property_media"') &&
    s.includes('WHEN "moderated_by" IS NULL THEN \'open\''),
)
/** Bloque de datos de 0294: de quitar FORCE a restaurarlo. */
const data0294 = (() => {
  const all = statements('0294_bloqueo_por_imagenes_security.sql')
  const from = all.findIndex((s) => s.endsWith('NO FORCE ROW LEVEL SECURITY;'))
  const to = all.indexOf('ALTER TABLE public.property_media FORCE ROW LEVEL SECURITY;')
  return all.slice(from, to + 1)
})()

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

const ADULT = '/media/relleno/properties/00000000-0000-4000-8000-000000000001/image.webp'
const MANUAL = '/media/relleno/properties/00000000-0000-4000-8000-000000000002/image.webp'

/** Estado anterior a una foto oculta por el filtro y otra ocultada a mano, sin alerta. */
async function scenario(tx: TxSql): Promise<string> {
  const tenant = seed.tenant('caribe')
  const [reviewer] = await tx<{ id: string }[]>`select id from auth."user" limit 1`
  await tx`alter table public.property_media no force row level security`
  for (const [url, by, score] of [
    [ADULT, null, 0.93],
    [MANUAL, reviewer?.id ?? null, 0.2],
  ] as const) {
    await tx`insert into public.property_media
      (tenant_id, kind, status, url, storage_key, mime_type, size_bytes, moderation_status,
       moderation_score, moderated_by, moderated_at)
      values (${tenant}, 'image', 'ready', ${url}, ${url.slice(7)}, 'image/webp', 1000,
       'rejected', ${score}, ${by}, now())`
  }
  await tx`alter table public.property_media force row level security`
  const [p] = await tx<{ id: string }[]>`
    select id from public.properties where tenant_id = ${tenant} and moderation_status = 'approved'
    order by created_at limit 1`
  if (!p) throw new Error('sin propiedad del seed')
  await tx`update public.properties set images = array_append(images, ${ADULT}),
    videos = array_append(videos, ${MANUAL}) where id = ${p.id}`
  return p.id
}

async function mediaState(tx: TxSql) {
  await tx`alter table public.property_media no force row level security`
  const rows = await tx<{ url: string; alert_status: string | null; blocks: boolean }[]>`
    select url, alert_status, blocks_publication as blocks from public.property_media
     where url in (${ADULT}, ${MANUAL})`
  await tx`alter table public.property_media force row level security`
  return Object.fromEntries(rows.map((r) => [r.url === ADULT ? 'adult' : 'manual', r]))
}

describe('Relleno de 0294 (y el paso 6 de 0291 que no hacía nada)', () => {
  it('causa: el UPDATE de multimedia de 0291 no toca ninguna fila como inmo_owner (RLS forzada)', async () => {
    expect(step6of0291).toBeDefined()
    await asOwner(async (tx) => {
      await scenario(tx)
      const res = await tx.unsafe(step6of0291 ?? '')
      expect(res.count).toBe(0)
      expect((await mediaState(tx)).adult?.alert_status).toBeNull()
    })
  })

  it('0294: alerta para lo oculto, y la foto adulta deja su propiedad sin publicar', async () => {
    expect(data0294.length).toBeGreaterThan(4)
    await asOwner(async (tx) => {
      const id = await scenario(tx)
      for (const s of data0294) await tx.unsafe(s)
      const m = await mediaState(tx)
      expect(m.adult).toMatchObject({ alert_status: 'open', blocks: true })
      // La ocultación manual de la plataforma: alerta revisada y NO bloquea.
      expect(m.manual).toMatchObject({ alert_status: 'reviewed', blocks: false })
      const [p] = await tx<{ moderation_status: string }[]>`
        select moderation_status from public.properties where id = ${id}`
      expect(p?.moderation_status).toBe('blocked')
      // Idempotente: otra pasada no cambia nada.
      for (const s of data0294) await tx.unsafe(s)
      expect((await mediaState(tx)).adult).toMatchObject({ alert_status: 'open', blocks: true })
    })
  })

  it('FORCE queda restaurado en property_media', async () => {
    await asOwner(async (tx) => {
      for (const s of data0294) await tx.unsafe(s)
      const [r] = await tx<{ force: boolean }[]>`
        select relforcerowsecurity as force from pg_class where oid = 'public.property_media'::regclass`
      expect(r?.force).toBe(true)
    })
  })
})
