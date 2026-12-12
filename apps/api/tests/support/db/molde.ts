import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type postgres from 'postgres'

/*
 * Base «molde» de las pruebas. Migrar ~120 migraciones y sembrar cuesta decenas de
 * segundos cada vez que se lanza vitest; el molde se prepara UNA vez (migrado y sembrado) y cada
 * ejecución/trabajador lo clona con `CREATE DATABASE … TEMPLATE …` (≈1 s).
 *
 * El nombre lleva una huella de lo que define el contenido (migraciones, seed, migrador y este
 * archivo): si cambia cualquiera, se crea un molde nuevo y el viejo queda sin uso. Los moldes
 * viejos se pueden borrar con la consulta de docs/proceso/PRUEBAS.md (nunca se borran solos: otra
 * persona podría estar usando uno).
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'src', 'db')

function archivos(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((e) => {
      const p = join(dir, e)
      return statSync(p).isDirectory() ? archivos(p) : [p]
    })
}

/** Huella (12 hex) del contenido que determina el molde. */
export function huellaMolde(): string {
  const h = createHash('sha256')
  const entradas = [
    ...archivos(join(SRC, 'migrations')),
    ...archivos(join(SRC, 'seed')),
    join(SRC, 'migrator.ts'),
    fileURLToPath(import.meta.url),
  ]
  for (const f of entradas) {
    h.update(f.slice(SRC.length))
    h.update(readFileSync(f))
  }
  return h.digest('hex').slice(0, 12)
}

export const nombreMolde = () => `inmobiliaria_molde_${huellaMolde()}_test`

/** Nombre de la base de un trabajador (1..N) derivada de la base base de la ejecución. */
export const nombreTrabajador = (database: string, pool: number) =>
  pool <= 1 ? database : `${database.replace(/_test$/, '')}_w${pool}_test`

/** Lock de aviso para que dos ejecuciones no creen/clonen el molde a la vez. */
const LOCK = "hashtext('inmobiliaria:molde-pruebas')"

type Sql = postgres.Sql

export async function conLockDeMolde<T>(root: Sql, fn: () => Promise<T>): Promise<T> {
  // El lock es de sesión: `root` debe ser un cliente de UNA sola conexión (max: 1).
  await root.unsafe(`select pg_advisory_lock(${LOCK})`)
  try {
    return await fn()
  } finally {
    await root.unsafe(`select pg_advisory_unlock(${LOCK})`)
  }
}

export async function existeBase(root: Sql, name: string): Promise<boolean> {
  const rows = await root`select 1 from pg_database where datname = ${name}`
  return rows.length > 0
}

export async function clonar(root: Sql, desde: string, nueva: string): Promise<void> {
  await root.unsafe(`DROP DATABASE IF EXISTS "${nueva}" WITH (FORCE)`)
  await root.unsafe(`CREATE DATABASE "${nueva}" TEMPLATE "${desde}"`)
}
