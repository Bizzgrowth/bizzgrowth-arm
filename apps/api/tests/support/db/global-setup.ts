import { existsSync } from 'node:fs'
import type { TestProject } from 'vitest/node'
import { createDb, createSqlClient } from '../../../src/db/client'
import { runMigrations } from '../../../src/db/migrator'
import { seedDatabase } from '../../../src/db/seed'
import { clonar, conLockDeMolde, existeBase, nombreMolde, nombreTrabajador } from './molde'

export interface TestDbUrls {
  app: string
  admin: string
  owner: string
  superuser: string
  /** app_media, solo si DATABASE_MEDIA_URL está definida: si no, el rol queda NOLOGIN. */
  media?: string
  database: string
}

declare module 'vitest' {
  export interface ProvidedContext {
    dbUrls: TestDbUrls
  }
}

function required(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(
      `Pruebas de BD: falta ${name} (definirla en apps/api/.env o en el entorno; ver .env.example)`,
    )
  }
  return value
}

function withDatabase(url: string, database: string): string {
  const u = new URL(url)
  u.pathname = `/${database}`
  return u.toString()
}

const urlsDe = (superuserBase: string, database: string): TestDbUrls => ({
  app: withDatabase(required('DATABASE_URL'), database),
  admin: withDatabase(required('DATABASE_ADMIN_URL'), database),
  owner: withDatabase(required('DATABASE_OWNER_URL'), database),
  superuser: withDatabase(superuserBase, database),
  ...(process.env.DATABASE_MEDIA_URL
    ? { media: withDatabase(process.env.DATABASE_MEDIA_URL, database) }
    : {}),
  database,
})

const migrar = (u: TestDbUrls) =>
  runMigrations({
    ownerUrl: u.owner,
    appUrl: u.app,
    adminUrl: u.admin,
    mediaUrl: u.media,
    superuserUrl: u.superuser,
  })

/**
 * Prepara las bases de prueba: un molde ya migrado y sembrado (se crea una sola vez, ver
 * molde.ts) y una copia por trabajador de vitest (`CREATE DATABASE … TEMPLATE …`, ≈1 s cada una).
 * Los roles son de clúster: el bootstrap reutiliza las mismas contraseñas del .env y, tras clonar,
 * se vuelve a ejecutar (idempotente) para fijar los topes por rol en la base nueva.
 * Se eliminan las copias al terminar; el molde se conserva.
 */
export default async function setup(project: TestProject) {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const database = process.env.TEST_DATABASE_NAME ?? 'inmobiliaria_test'
  if (!/^[a-z0-9_]+_test$/.test(database)) {
    throw new Error('TEST_DATABASE_NAME debe terminar en _test (protección contra borrados)')
  }
  const superuserBase = required('DATABASE_SUPERUSER_URL')
  const urls = urlsDe(superuserBase, database)
  const trabajadores = Math.max(1, Number(project.vitest.config.maxWorkers) || 1)
  const nombres = Array.from({ length: trabajadores }, (_, i) => nombreTrabajador(database, i + 1))

  const root = createSqlClient(superuserBase, { max: 1 })
  const dropAll = async () => {
    for (const n of nombres) await root.unsafe(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`)
  }
  await dropAll()

  const molde = nombreMolde()
  await conLockDeMolde(root, async () => {
    if (!(await existeBase(root, molde))) {
      // Se construye con otro nombre y se renombra al final: un molde a medias nunca se usa.
      const parcial = `${molde.replace(/_test$/, '')}_tmp_test`
      await root.unsafe(`DROP DATABASE IF EXISTS "${parcial}" WITH (FORCE)`)
      await root.unsafe(`CREATE DATABASE "${parcial}"`)
      const u = urlsDe(superuserBase, parcial)
      await migrar(u)
      const admin = createDb(u.admin, { max: 2 })
      try {
        await seedDatabase(admin.db)
      } finally {
        await admin.close()
      }
      await root.unsafe(`ALTER DATABASE "${parcial}" RENAME TO "${molde}"`)
    }
    for (const n of nombres) await clonar(root, molde, n)
  })
  // Tras clonar: bootstrap idempotente (topes por rol de ESTA base); las migraciones ya están.
  for (const n of nombres) await migrar(urlsDe(superuserBase, n))

  project.provide('dbUrls', urls)

  return async () => {
    await dropAll()
    await root.end({ timeout: 5 })
  }
}
