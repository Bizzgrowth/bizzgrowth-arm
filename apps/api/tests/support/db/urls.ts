import type { TestDbUrls } from './global-setup'
import { nombreTrabajador } from './molde'

/** Cambia la base de una URL (misma credencial y servidor). */
export function conBase(url: string, database: string): string {
  const u = new URL(url)
  u.pathname = `/${database}`
  return u.toString()
}

/**
 * URLs de la base del TRABAJADOR actual: cada trabajador de vitest tiene su propia copia
 * de la base (clonada del molde), así dos archivos corren a la vez sin pisarse. El trabajador 1
 * usa la base «principal» (`TEST_DATABASE_NAME`).
 */
export function urlsDeTrabajador(
  base: TestDbUrls,
  pool = Number(process.env.VITEST_POOL_ID ?? 1),
): TestDbUrls {
  const database = nombreTrabajador(base.database, pool)
  if (database === base.database) return base
  return {
    app: conBase(base.app, database),
    admin: conBase(base.admin, database),
    owner: conBase(base.owner, database),
    superuser: conBase(base.superuser, database),
    ...(base.media ? { media: conBase(base.media, database) } : {}),
    database,
  }
}
