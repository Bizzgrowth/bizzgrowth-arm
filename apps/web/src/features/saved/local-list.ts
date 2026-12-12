import { useSyncExternalStore } from 'react'

/*
 * Lista guardada SOLO en el navegador (`localStorage`) para `useSyncExternalStore`, sin
 * dependencias. La usan "Guardados" y "Vistos recientemente":
 *  - Clave versionada; cada entrada se sanea al leer (puede venir de otra versión o manipulada);
 *    sin duplicados, ordenada y recortada al máximo.
 *  - Todo con try/catch: en modo privado o con el almacenamiento bloqueado la lista vive en memoria
 *    durante la visita y nada se rompe.
 *  - Varias pestañas: el evento `storage` sincroniza.
 *  - Al hidratar (y en el HTML del build) la lista es vacía: el primer render coincide con el HTML.
 */

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Id de inmueble válido (en minúsculas) o `null`. */
export const uuidOf = (v: unknown): string | null =>
  typeof v === 'string' && UUID_RE.test(v) ? v.toLowerCase() : null

/** Fecha ISO válida o `null`. */
export const isoOf = (v: unknown): string | null =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null

export interface LocalListOptions<T extends { id: string }> {
  key: string
  limit: number
  /** Entrada leída → entrada válida o `null` (se descarta). */
  sanitize: (raw: unknown) => T | null
  /** Fecha de la entrada (ISO): la lista va de la más reciente a la más antigua. */
  dateOf: (entry: T) => string
}

export interface LocalList<T extends { id: string }> {
  key: string
  limit: number
  parse: (json: string | null) => readonly T[]
  get: () => readonly T[]
  has: (id: string) => boolean
  /** Ordena, recorta, guarda y avisa. `false` si no se pudo persistir (queda en memoria). */
  commit: (next: readonly T[]) => boolean
  /** Solo para pruebas: olvida lo leído (la próxima lectura vuelve al almacenamiento). */
  reset: () => void
  useList: () => readonly T[]
  useHas: (id: string) => boolean
  useCount: () => number
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function createLocalList<T extends { id: string }>(
  options: LocalListOptions<T>,
): LocalList<T> {
  const { key, limit, sanitize, dateOf } = options
  const EMPTY: readonly T[] = Object.freeze([])
  const byDate = (a: T, b: T) => dateOf(b).localeCompare(dateOf(a))

  const normalize = (list: readonly T[]): readonly T[] => {
    const seen = new Set<string>()
    const out: T[] = []
    for (const e of [...list].sort(byDate)) {
      if (seen.has(e.id)) continue
      seen.add(e.id)
      out.push(e)
    }
    return out.slice(0, limit)
  }

  const parse = (json: string | null): readonly T[] => {
    if (!json) return EMPTY
    try {
      const raw: unknown = JSON.parse(json)
      if (!Array.isArray(raw)) return EMPTY
      return normalize(raw.flatMap((item) => sanitize(item) ?? []))
    } catch {
      return EMPTY
    }
  }

  let entries: readonly T[] | null = null
  let ids = new Set<string>()
  const listeners = new Set<() => void>()

  const set = (next: readonly T[]) => {
    entries = next
    ids = new Set(next.map((e) => e.id))
    for (const l of listeners) l()
  }

  const get = (): readonly T[] => {
    if (entries === null) {
      let raw: string | null = null
      try {
        raw = storage()?.getItem(key) ?? null
      } catch {
        raw = null
      }
      entries = parse(raw)
      ids = new Set(entries.map((e) => e.id))
    }
    return entries
  }

  const has = (id: string) => {
    get()
    return ids.has(id.toLowerCase())
  }

  const commit = (next: readonly T[]): boolean => {
    const list = next.length === 0 ? EMPTY : normalize(next)
    let persisted = true
    try {
      const s = storage()
      if (!s) persisted = false
      else if (list.length === 0) s.removeItem(key)
      else s.setItem(key, JSON.stringify(list))
    } catch {
      persisted = false
    }
    set(list)
    return persisted
  }

  const onStorage = (e: StorageEvent) => {
    // `key === null` = otra pestaña vació todo el almacenamiento.
    if (e.key !== key && e.key !== null) return
    set(parse(e.key === null ? null : e.newValue))
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    if (listeners.size === 1 && typeof window !== 'undefined') {
      window.addEventListener('storage', onStorage)
    }
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0 && typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage)
      }
    }
  }

  const serverList = () => EMPTY
  const serverFalse = () => false
  const serverZero = () => 0

  return {
    key,
    limit,
    parse,
    get,
    has,
    commit,
    reset: () => {
      entries = null
      ids = new Set()
    },
    useList: () => useSyncExternalStore(subscribe, get, serverList),
    useHas: (id: string) => useSyncExternalStore(subscribe, () => has(id), serverFalse),
    useCount: () => useSyncExternalStore(subscribe, () => get().length, serverZero),
  }
}
