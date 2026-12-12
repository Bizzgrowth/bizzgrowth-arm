import { sql } from 'drizzle-orm'
import type { Db, Tx } from '../db/client'
import { JOB_NAMES, MEDIA_JOB_NAMES } from '../integrations/runtime'

/** Rol de base del servicio `media` (migración 0130; lo crea el bootstrap del migrador). */
export const MEDIA_DB_ROLE = 'app_media'

/**
 * Colas que el servicio `media` consume y a las que encola (nada más de pg-boss). más la de
 * «video listo» del copiloto, que `media` solo ENCOLA (la consume la API y lleva solo ids y el
 * resultado, ningún dato de clientes).
 */
export const MEDIA_QUEUE_NAMES: readonly string[] = [
  ...Object.values(MEDIA_JOB_NAMES),
  JOB_NAMES.copilotVideoDone,
]

/** Tablas de pg-boss que `media` usa y con qué permisos (las que falten se omiten). */
const TABLE_GRANTS: Record<string, string> = {
  version: 'SELECT',
  queue: 'SELECT',
  job: 'SELECT, INSERT, UPDATE, DELETE',
  schedule: 'SELECT, INSERT, UPDATE, DELETE',
  instance: 'SELECT, INSERT, UPDATE, DELETE',
}
/** Tablas donde `media` solo ve las filas de sus colas (más la partición de cada cola, abajo). */
const RLS_TABLES = ['job', 'schedule'] as const
const IDENT_RE = /^[a-z_][a-z0-9_]*$/
/** Versión de la política de las colas de `media` (se sube al cambiar `MEDIA_QUEUE_NAMES`). */
const POLICY_VERSION = 3

const exists = async (tx: Tx, query: ReturnType<typeof sql>) => {
  const [row] = await tx.execute<{ ok: boolean }>(query)
  return row?.ok === true
}

/**
 * Permisos de `app_media` sobre la cola pg-boss (SEC-14). Las tablas de pg-boss las crea y
 * migra pg-boss al arrancar la API, a nombre de `app_admin`: solo su dueño puede concederlas, por
 * eso esto lo hace la API (no la migración) justo después de `boss.start()`, en cada arranque
 * (idempotente; cubre también una base nueva y las actualizaciones de pg-boss).
 *
 *  - Lectura de `version` y `queue` (arranque del worker, caché de colas, salud).
 *  - `job` y `schedule`: con RLS, SOLO las filas de las colas de multimedia. El resto de trabajos
 *    (mensajes entrantes de WhatsApp, respuestas del bot…) llevan datos de clientes
 *    y `media` abre archivos no confiables con ffmpeg/libvips: no los ve. `app_admin` (BYPASSRLS,
 *    y dueño) no se ve afectado.
 *  - `instance`: registro de instancias de pg-boss (metadatos: nombre de host, latido).
 *  - La partición de `job` donde viven las colas de multimedia (`queue.table_name`, hoy
 *    `job_common`, compartida con las demás colas): pg-boss la consulta directamente, así que
 *    lleva el mismo permiso y la misma política. Las particiones propias de otras colas y las de
 *    estadísticas (`queue_stats_*`) no se conceden.
 *
 * Sin el rol (base sin la migración 0130) no hace nada. Los cambios de esquema (activar RLS, crear
 * la política) solo se hacen si faltan: así un arranque normal no bloquea la tabla de trabajos.
 */
export async function grantMediaQueueAccess(admin: Db): Promise<'granted' | 'no-role'> {
  return admin.transaction(async (tx) => {
    if (
      !(await exists(
        tx,
        sql`select exists (select 1 from pg_roles where rolname = ${MEDIA_DB_ROLE}) as ok`,
      ))
    ) {
      return 'no-role'
    }
    // Varias réplicas de la API arrancando a la vez: una sola aplica los cambios.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('inmobiliaria:media-queue-access'))`)
    await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA pgboss TO ${MEDIA_DB_ROLE}`))
    for (const [table, privileges] of Object.entries(TABLE_GRANTS)) {
      const present = await exists(
        tx,
        sql`select to_regclass(${`pgboss.${table}`}) is not null as ok`,
      )
      if (present) {
        await tx.execute(sql.raw(`GRANT ${privileges} ON pgboss.${table} TO ${MEDIA_DB_ROLE}`))
      }
    }
    const names = MEDIA_QUEUE_NAMES.map((n) => `'${n.replaceAll("'", "''")}'`).join(', ')
    const partitions = await tx.execute<{ table_name: string }>(
      sql.raw(
        `select distinct table_name from pgboss.queue where name in (${names}) and table_name <> 'job'`,
      ),
    )
    const rlsTables: string[] = [...RLS_TABLES]
    for (const { table_name: table } of partitions) {
      if (!IDENT_RE.test(table)) throw new Error(`tabla de cola inesperada: ${table}`)
      await tx.execute(
        sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON pgboss.${table} TO ${MEDIA_DB_ROLE}`),
      )
      rlsTables.push(table)
    }
    for (const table of rlsTables) {
      const enabled = await exists(
        tx,
        sql`select c.relrowsecurity as ok from pg_class c
            join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'pgboss' and c.relname = ${table}`,
      )
      if (!enabled) {
        await tx.execute(sql.raw(`ALTER TABLE pgboss.${table} ENABLE ROW LEVEL SECURITY`))
      }
      // Si cambia la lista de colas, se sube el sufijo de versión de la política y se quitan
      // las anteriores (v2, cola `media-avatar`; v3, video del copiloto y su aviso).
      const policy = `${table}_media_v${POLICY_VERSION}`
      for (let v = 1; v < POLICY_VERSION; v++) {
        const old = `${table}_media_v${v}`
        const stale = await exists(
          tx,
          sql`select exists (
                select 1 from pg_policies
                where schemaname = 'pgboss' and tablename = ${table} and policyname = ${old}
              ) as ok`,
        )
        if (stale) await tx.execute(sql.raw(`DROP POLICY ${old} ON pgboss.${table}`))
      }
      const hasPolicy = await exists(
        tx,
        sql`select exists (
              select 1 from pg_policies
              where schemaname = 'pgboss' and tablename = ${table} and policyname = ${policy}
            ) as ok`,
      )
      if (!hasPolicy) {
        await tx.execute(
          sql.raw(
            `CREATE POLICY ${policy} ON pgboss.${table} FOR ALL TO ${MEDIA_DB_ROLE} ` +
              `USING (name IN (${names})) WITH CHECK (name IN (${names}))`,
          ),
        )
      }
    }
    return 'granted'
  })
}
