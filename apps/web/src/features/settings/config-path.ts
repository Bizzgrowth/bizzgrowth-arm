/*
 * Claves con punto de la configuración de una integración (`defaults.id_city` →
 * `config.defaults.id_city`). El formulario parte de la configuración guardada para NO perder lo
 * que no tiene campo (p. ej. `sync_enabled`, `cities` o los mapeos de columnas).
 */

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export function getPath(obj: Obj, path: string): unknown {
  let cur: unknown = obj
  for (const part of path.split('.')) {
    if (!isObj(cur)) return undefined
    cur = cur[part]
  }
  return cur
}

/** Copia con `path` = `value` (`undefined` lo quita; un objeto que queda vacío también). */
export function withPath(obj: Obj, path: string, value: unknown): Obj {
  const [head = '', ...rest] = path.split('.')
  const out: Obj = { ...obj }
  if (rest.length === 0) {
    if (value === undefined) delete out[head]
    else out[head] = value
    return out
  }
  const child = withPath(isObj(out[head]) ? (out[head] as Obj) : {}, rest.join('.'), value)
  if (Object.keys(child).length === 0) delete out[head]
  else out[head] = child
  return out
}
