/** Utilidades compartidas por `generar.ts` y `medir.ts`: nombre de la base y URLs. */
import { createHash } from 'node:crypto'

/** Base de carga (nunca la de desarrollo): debe terminar en `_carga`. */
export function nombreBase(): string {
  const base = process.env.CARGA_DATABASE_NAME ?? 'inmobiliaria_carga'
  if (!/^[a-z0-9_]+_carga$/.test(base)) {
    throw new Error('CARGA_DATABASE_NAME debe terminar en _carga (protección contra borrados)')
  }
  return base
}

export function requerida(nombre: string): string {
  const v = process.env[nombre]
  if (!v) throw new Error(`Falta ${nombre} (apps/api/.env)`)
  return v
}

/** La URL de la variable `nombre` apuntando a la base `base`. */
export function conUrlDe(nombre: string, base: string): string {
  const u = new URL(requerida(nombre))
  u.pathname = `/${base}`
  return u.toString()
}

/** Mismo id que `carga.uid(kind, i)` del SQL: md5(kind:i) como uuid v4 (versión y variante fijas). */
export function uid(kind: string, i: number): string {
  return uuidDeMd5(createHash('md5').update(`${kind}:${i}`).digest('hex'))
}

/** md5 en hex → uuid con versión 4 y variante RFC 9562 (los ids "crudos" no validan como uuid). */
export function uuidDeMd5(h: string): string {
  const variante = '89ab'[Number.parseInt(h.charAt(16), 16) % 4]
  const v = `${h.slice(0, 12)}4${h.slice(13, 16)}${variante}${h.slice(17)}`
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20)}`
}
