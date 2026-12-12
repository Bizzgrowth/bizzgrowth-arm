/**
 * Generador de carga masiva. Crea la base APARTE `inmobiliaria_carga` en el Postgres de
 * desarrollo, le aplica el migrador completo (bootstrap + migraciones, como en producción) y la
 * llena con `generate_series` (SQL en `sql/`), de forma determinista.
 *
 *   npx tsx scripts/carga/generar.ts               # volumen completo (~300k propiedades, ~1M leads…)
 *   npx tsx scripts/carga/generar.ts --escala=0.05 # prueba rápida (5 %)
 *
 * Lee las URLs de `apps/api/.env` (DATABASE_SUPERUSER_URL, DATABASE_URL, DATABASE_ADMIN_URL,
 * DATABASE_OWNER_URL). Borrar: ver README.md de esta carpeta.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSqlClient } from '../../apps/api/src/db/client'
import { runMigrations } from '../../apps/api/src/db/migrator'
import { conUrlDe, nombreBase, requerida } from './entorno'

const aqui = dirname(fileURLToPath(import.meta.url))

/** Volumen a escala 1: total y cuántos son de la inmobiliaria grande. */
const VOLUMEN: Record<string, [number, number]> = {
  owners: [150_000, 25_000],
  properties: [300_000, 50_000],
  leads: [1_000_000, 170_000],
  appointments: [200_000, 34_000],
  escalations: [100_000, 17_000],
  audit: [2_000_000, 340_000],
  outbox: [1_000_000, 170_000],
  dedup: [1_000_000, 170_000],
  monitor: [1_000_000, 170_000],
}
/** Mensajes repartidos en turno (~3 por conversación) + 100 conversaciones largas. */
const MENSAJES = 2_900_000
const MENSAJES_LARGAS = 1_000

function escala(): number {
  const arg = process.argv.find((a) => a.startsWith('--escala='))
  const n = arg ? Number(arg.slice('--escala='.length)) : 1
  if (!Number.isFinite(n) || n < 0.01 || n > 2) throw new Error('--escala debe estar entre 0.01 y 2')
  return n
}

function marcadores(s: number): Record<string, number> {
  const out: Record<string, number> = { tenants: 200 }
  for (const [k, [total, grande]] of Object.entries(VOLUMEN)) {
    out[k] = Math.round(total * s)
    out[`${k}_g`] = Math.round(grande * s)
  }
  out.messages = Math.round(MENSAJES * s)
  out.long_messages = Math.max(10, Math.round(MENSAJES_LARGAS * s))
  return out
}

function sustituir(texto: string, valores: Record<string, number>): string {
  return texto.replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
    const v = valores[k]
    if (v === undefined) throw new Error(`Marcador desconocido {{${k}}}`)
    return String(v)
  })
}

const seg = (desde: number) => `${((performance.now() - desde) / 1000).toFixed(1)} s`

async function main() {
  const apiEnv = join(aqui, '../../apps/api/.env')
  if (existsSync(apiEnv)) process.loadEnvFile(apiEnv)
  const base = nombreBase()
  const s = escala()
  const valores = marcadores(s)
  const inicio = performance.now()
  console.log(`[carga] base ${base}, escala ${s}`)

  const superBase = requerida('DATABASE_SUPERUSER_URL')
  const root = createSqlClient(superBase, { max: 1 })
  try {
    await root.unsafe(`DROP DATABASE IF EXISTS "${base}" WITH (FORCE)`)
    await root.unsafe(`CREATE DATABASE "${base}"`)
  } finally {
    await root.end({ timeout: 5 })
  }
  await runMigrations({
    ownerUrl: conUrlDe('DATABASE_OWNER_URL', base),
    appUrl: conUrlDe('DATABASE_URL', base),
    adminUrl: conUrlDe('DATABASE_ADMIN_URL', base),
    superuserUrl: conUrlDe('DATABASE_SUPERUSER_URL', base),
    log: (m) => console.log(`[carga] ${m}`),
  })
  console.log(`[carga] migraciones listas (${seg(inicio)})`)

  const sql = createSqlClient(conUrlDe('DATABASE_SUPERUSER_URL', base), { max: 1 })
  try {
    // Superusuario + replica: sin triggers (códigos, auditoría encadenada, guardas) ni RLS; los
    // contadores se recalculan al final (99-cierre.sql).
    await sql.unsafe(`set session_replication_role = replica;
      set synchronous_commit = off; set jit = off; set work_mem = '64MB'; set maintenance_work_mem = '256MB'`)
    // Los índices que no respaldan una restricción se quitan durante la carga y se reconstruyen
    // al final (ordenar y construir de una vez es mucho más rápido que insertar millones de
    // uuid aleatorios en un B-tree que no cabe en memoria). Las PK/UNIQUE se mantienen.
    const indices = await sql<{ nombre: string; def: string }[]>`
      select i.indexname as nombre, i.indexdef as def from pg_indexes i
      where i.schemaname = 'public'
        and not exists (select 1 from pg_constraint c where c.conname = i.indexname)`
    for (const i of indices) await sql.unsafe(`drop index public."${i.nombre}"`)
    console.log(`[carga] ${indices.length} índices secundarios quitados durante la carga`)
    const archivos = readdirSync(join(aqui, 'sql'))
      .filter((f) => f.endsWith('.sql'))
      .sort()
    for (const f of archivos) {
      const t = performance.now()
      await sql.unsafe(sustituir(readFileSync(join(aqui, 'sql', f), 'utf8'), valores))
      console.log(`[carga] ${f} (${seg(t)})`)
    }
    const ti = performance.now()
    await sql.unsafe('set max_parallel_maintenance_workers = 2')
    for (const i of indices) await sql.unsafe(i.def)
    console.log(`[carga] ${indices.length} índices reconstruidos (${seg(ti)})`)
    const t = performance.now()
    await sql.unsafe('set session_replication_role = origin')
    await sql.unsafe('vacuum (analyze)')
    console.log(`[carga] vacuum analyze (${seg(t)})`)
    const filas = await sql<{ tabla: string; filas: number }[]>`
      select relname as tabla, n_live_tup::bigint as filas from pg_stat_user_tables
      where n_live_tup > 0 order by n_live_tup desc limit 25`
    for (const r of filas) console.log(`  ${r.tabla.padEnd(28)} ${Number(r.filas).toLocaleString('es-CO')}`)
    const [tam] = await sql<{ tam: string }[]>`
      select pg_size_pretty(pg_database_size(current_database())) as tam`
    console.log(`[carga] listo en ${seg(inicio)}; tamaño ${tam?.tam}`)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

main().catch((err: unknown) => {
  console.error('[carga] error:', err instanceof Error ? err.message : err)
  process.exit(1)
})
