import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import type { Sql } from 'postgres'
import { createSqlClient } from './client'

/** Roles con nombre fijo: las migraciones SQL los referencian. */
export const APP_USER_ROLE = 'app_user'
export const APP_ADMIN_ROLE = 'app_admin'
export const REPORT_ROLE = 'app_report'
export const PUBLIC_ROLE = 'app_public'
/** Servicio `media`: solo multimedia y sus colas, sin BYPASSRLS (migración 0130). */
export const MEDIA_ROLE = 'app_media'

/**
 * red de seguridad contra consultas desbocadas, por rol y por base (ALTER ROLE … IN
 * DATABASE, en el bootstrap: inmo_owner no puede cambiar la configuración de otros roles).
 *  - app_user (peticiones): ninguna consulta de la API debe pasar de unos cientos de ms; 30 s
 *    corta lo patológico sin romper una operación grande legítima (exportación, importación por
 *    lotes). Una transacción abierta y ociosa más de 60 s se aborta (libera bloqueos y conexiones).
 *  - app_admin (sistema, trabajos y mantenimiento por lotes): 5 min.
 * inmo_owner (migraciones: índices sobre tablas grandes) queda sin tope. `runReportQuery` fija
 * además su propio `SET LOCAL statement_timeout`, más corto.
 */
export const ROLE_TIMEOUTS: Record<string, Record<string, string>> = {
  [APP_USER_ROLE]: { statement_timeout: '30s', idle_in_transaction_session_timeout: '60s' },
  [APP_ADMIN_ROLE]: { statement_timeout: '5min' },
}

export interface MigratorConfig {
  /** inmo_owner: dueño de los objetos; aplica las migraciones. Obligatoria. */
  ownerUrl: string
  /** app_user (de aquí se toma la contraseña del rol). Obligatoria con bootstrap. */
  appUrl?: string
  /** app_admin (de aquí se toma la contraseña del rol). Obligatoria con bootstrap. */
  adminUrl?: string
  /**
   * app_media (de aquí se toma la contraseña del rol). Opcional: sin ella el rol se crea NOLOGIN
   * si no existe (las migraciones lo referencian) y, si ya existe, no se toca.
   */
  mediaUrl?: string
  /**
   * Superusuario: crea/actualiza roles, extensiones y permisos de la base (bootstrap).
   * Si falta, se asume que un administrador ya los preparó (base gestionada).
   */
  superuserUrl?: string
  /** Carpeta de migraciones (por defecto `./migrations` junto a este archivo/bundle). */
  migrationsFolder?: string
  log?: (msg: string) => void
}

interface Credentials {
  user: string
  password: string
  database: string
}

function credentials(url: string, label: string): Credentials {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new Error(`${label} no es una URL válida`)
  }
  const user = decodeURIComponent(u.username)
  const password = decodeURIComponent(u.password)
  const database = decodeURIComponent(u.pathname.replace(/^\//, ''))
  if (!user || !password || !database) {
    throw new Error(`${label} debe incluir usuario, contraseña y base de datos`)
  }
  return { user, password, database }
}

export function defaultMigrationsFolder(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return join(here, 'migrations')
}

async function ensureLoginRole(sql: Sql, name: string, password: string, attrs: string) {
  const [exists] = await sql`select 1 from pg_roles where rolname = ${name}`
  const verb = exists ? 'ALTER' : 'CREATE'
  const [row] = await sql<{ stmt: string }[]>`
    select format(${`${verb} ROLE %I WITH LOGIN PASSWORD %L ${attrs}`}, ${name}::text, ${password}::text) as stmt`
  if (!row) throw new Error(`No se pudo preparar el rol ${name}`)
  await sql.unsafe(row.stmt)
}

async function ensureNologinRole(sql: Sql, name: string) {
  const [exists] = await sql`select 1 from pg_roles where rolname = ${name}`
  const verb = exists ? 'ALTER' : 'CREATE'
  await sql.unsafe(
    `${verb} ROLE ${name} WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT`,
  )
}

/**
 * Bootstrap idempotente como superusuario: roles, dueño de la base, conexión,
 * extensiones y endurecimiento (set_config fuera de PUBLIC).
 */
export async function bootstrap(config: MigratorConfig): Promise<void> {
  const log = config.log ?? (() => {})
  if (!config.superuserUrl) return
  if (!config.appUrl || !config.adminUrl) {
    throw new Error(
      'El bootstrap requiere DATABASE_URL (app_user) y DATABASE_ADMIN_URL (app_admin)',
    )
  }
  const owner = credentials(config.ownerUrl, 'DATABASE_OWNER_URL')
  const app = credentials(config.appUrl, 'DATABASE_URL')
  const admin = credentials(config.adminUrl, 'DATABASE_ADMIN_URL')
  if (app.user !== APP_USER_ROLE) throw new Error(`DATABASE_URL debe usar el rol ${APP_USER_ROLE}`)
  if (admin.user !== APP_ADMIN_ROLE) {
    throw new Error(`DATABASE_ADMIN_URL debe usar el rol ${APP_ADMIN_ROLE}`)
  }
  const media = config.mediaUrl ? credentials(config.mediaUrl, 'DATABASE_MEDIA_URL') : null
  if (media && media.user !== MEDIA_ROLE) {
    throw new Error(`DATABASE_MEDIA_URL debe usar el rol ${MEDIA_ROLE}`)
  }
  const databases = [
    owner.database,
    app.database,
    admin.database,
    media?.database ?? owner.database,
  ]
  if (new Set(databases).size !== 1) {
    throw new Error(
      'DATABASE_URL, DATABASE_ADMIN_URL, DATABASE_MEDIA_URL y DATABASE_OWNER_URL deben apuntar a la misma base',
    )
  }

  const sql = createSqlClient(config.superuserUrl, { max: 1 })
  try {
    const [su] = await sql<{ rolsuper: boolean }[]>`
      select rolsuper from pg_roles where rolname = current_user`
    if (!su?.rolsuper) throw new Error('DATABASE_SUPERUSER_URL debe ser un superusuario')
    const [db] = await sql<{ db: string }[]>`select current_database() as db`
    if (db?.db !== owner.database) {
      throw new Error('DATABASE_SUPERUSER_URL debe apuntar a la misma base que DATABASE_OWNER_URL')
    }

    // Roles de clúster (idempotente: crea o actualiza contraseña y atributos).
    const base = 'NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION'
    await ensureLoginRole(sql, owner.user, owner.password, `${base} NOBYPASSRLS INHERIT`)
    await ensureLoginRole(sql, app.user, app.password, `${base} NOBYPASSRLS INHERIT`)
    await ensureLoginRole(sql, admin.user, admin.password, `${base} BYPASSRLS INHERIT`)
    await ensureNologinRole(sql, REPORT_ROLE)
    await ensureNologinRole(sql, PUBLIC_ROLE)
    // media: sin BYPASSRLS ni herencia (sus permisos son solo los suyos, migración 0130).
    if (media) {
      await ensureLoginRole(sql, MEDIA_ROLE, media.password, `${base} NOBYPASSRLS NOINHERIT`)
    } else {
      const [present] = await sql`select 1 from pg_roles where rolname = ${MEDIA_ROLE}`
      if (!present) await ensureNologinRole(sql, MEDIA_ROLE)
    }
    // app_user puede hacer SET ROLE a los roles restringidos, sin heredar sus permisos ni
    // sus políticas (INHERIT FALSE).
    await sql.unsafe(
      `GRANT ${REPORT_ROLE}, ${PUBLIC_ROLE} TO ${APP_USER_ROLE} WITH INHERIT FALSE, SET TRUE`,
    )
    log(
      `roles listos: ${owner.user}, ${APP_USER_ROLE}, ${APP_ADMIN_ROLE}, ${MEDIA_ROLE}${media ? '' : ' (sin contraseña)'}, ${REPORT_ROLE}, ${PUBLIC_ROLE}`,
    )

    // La base pertenece a inmo_owner (y con ello el esquema public, vía pg_database_owner).
    await execOwner(sql, owner.database, owner.user)
    await sql.unsafe(`REVOKE ALL ON DATABASE ${quoteIdent(owner.database)} FROM PUBLIC`)
    await sql.unsafe(
      `GRANT CONNECT ON DATABASE ${quoteIdent(owner.database)} TO ${APP_USER_ROLE}, ${APP_ADMIN_ROLE}, ${MEDIA_ROLE}`,
    )

    // tope por rol EN ESTA BASE (los roles son del clúster: así no afecta a otras bases).
    for (const [role, settings] of Object.entries(ROLE_TIMEOUTS)) {
      for (const [name, value] of Object.entries(settings)) {
        await sql.unsafe(
          `ALTER ROLE ${role} IN DATABASE ${quoteIdent(owner.database)} SET ${name} = '${value}'`,
        )
      }
    }

    // btree_gist: restricciones EXCLUDE "un cupo, una cita" (0326).
    for (const ext of ['vector', 'unaccent', 'pg_trgm', 'pgcrypto', 'btree_gist']) {
      await sql.unsafe(`CREATE EXTENSION IF NOT EXISTS ${ext} WITH SCHEMA public`)
    }

    // set_config permitiría a una consulta del rol de reportes cambiar app.tenant_id.
    // Se retira de PUBLIC y se concede solo a los roles que fijan el contexto.
    await sql.unsafe(
      'REVOKE EXECUTE ON FUNCTION pg_catalog.set_config(text, text, boolean) FROM PUBLIC',
    )
    await sql.unsafe(
      `GRANT EXECUTE ON FUNCTION pg_catalog.set_config(text, text, boolean) TO ${quoteIdent(owner.user)}, ${APP_USER_ROLE}, ${APP_ADMIN_ROLE}`,
    )
    log(`base ${owner.database}: dueño ${owner.user}, extensiones y permisos listos`)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

async function execOwner(sql: Sql, database: string, owner: string) {
  await sql.unsafe(`ALTER DATABASE ${quoteIdent(database)} OWNER TO ${quoteIdent(owner)}`)
}

/** Verifica que existan los roles que referencian las migraciones (sin bootstrap). */
async function assertRoles(sql: Sql) {
  const required = [APP_USER_ROLE, APP_ADMIN_ROLE, MEDIA_ROLE, REPORT_ROLE, PUBLIC_ROLE]
  const rows = await sql<{ rolname: string }[]>`
    select rolname from pg_roles where rolname = any(${required}::text[])`
  const found = new Set(rows.map((r) => r.rolname))
  const missing = required.filter((r) => !found.has(r))
  if (missing.length > 0) {
    throw new Error(
      `Faltan roles: ${missing.join(', ')}. Configure DATABASE_SUPERUSER_URL para crearlos.`,
    )
  }
}

/** Bootstrap (si hay superusuario) + migraciones Drizzle como inmo_owner. Idempotente. */
export async function runMigrations(config: MigratorConfig): Promise<void> {
  const log = config.log ?? (() => {})
  const folder = config.migrationsFolder ?? defaultMigrationsFolder()
  if (!existsSync(join(folder, 'meta', '_journal.json'))) {
    throw new Error(`No se encontraron migraciones en ${folder}`)
  }
  await bootstrap(config)

  const sql = createSqlClient(config.ownerUrl, { max: 1 })
  try {
    await assertRoles(sql)
    // Un solo runner a la vez (varias réplicas arrancando a la par).
    await sql`select pg_advisory_lock(hashtext('inmobiliaria:migrations'))`
    try {
      await migrate(drizzle(sql), {
        migrationsFolder: folder,
        migrationsSchema: 'drizzle',
        migrationsTable: '__drizzle_migrations',
      })
    } finally {
      await sql`select pg_advisory_unlock(hashtext('inmobiliaria:migrations'))`
    }
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from drizzle.__drizzle_migrations`
    log(`migraciones aplicadas: ${row?.n ?? 0}`)
  } finally {
    await sql.end({ timeout: 5 })
  }
}
