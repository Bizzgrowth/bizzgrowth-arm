/**
 * caché corta en memoria del proceso, con TTL y tope de entradas (las más antiguas salen
 * primero). Entrega SIEMPRE una copia (`structuredClone`): quien la use puede modificar la
 * respuesta (p. ej. enmascarar teléfonos para read_only) sin alterar lo guardado. Varias
 * réplicas = una caché por réplica. Usos: estadísticas del dashboard por tenant, facetas del
 * portal (ver docs/arquitectura/ESCALA.md) y respuestas públicas.
 */
const MAX_ENTRIES = 500

interface Entry<T> {
  at: number
  value: T
}

export interface TtlCacheOptions {
  /**
   * Vencido pero presente: se entrega el valor viejo y se recarga en segundo plano (una recarga
   * a la vez por clave; si falla, se conserva el viejo). Solo para cargas que abren su PROPIA
   * transacción (la de la petición ya habrá terminado).
   */
  staleWhileRevalidate?: boolean
  /**
   * edad máxima (ms, después del TTL) a la que todavía se entrega lo viejo. Pasada, se
   * espera la carga como si no hubiera nada (acota la frescura de una clave que se pide poco).
   * Sin valor: sin tope.
   */
  maxStaleMs?: number
}

export function createTtlCache<T>(maxEntries = MAX_ENTRIES) {
  const entries = new Map<string, Entry<T>>()
  /**
   * UNA carga a la vez por clave. Sin esto, al vencer una entrada muy pedida (el inicio
   * del portal) cada petición simultánea lanzaba su propia consulta (estampida): con 50 visitas
   * por segundo eran 50 consultas iguales en vez de una. Si la carga falla, todas las que
   * esperaban reciben el mismo error y la siguiente vuelve a intentar.
   */
  const loading = new Map<string, Promise<T>>()

  function loadOnce(key: string, load: () => Promise<T>): Promise<T> {
    const current = loading.get(key)
    if (current) return current
    const at = Date.now()
    const pending = load()
      .then((value) => {
        store(key, value, at)
        return value
      })
      .finally(() => loading.delete(key))
    loading.set(key, pending)
    return pending
  }

  function store(key: string, value: T, at: number) {
    entries.delete(key)
    entries.set(key, { at, value })
    // Orden de inserción del Map = el más antiguo primero.
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) break
      entries.delete(oldest)
    }
  }

  /** Recarga en segundo plano (la misma carga compartida); si falla, se conserva lo viejo. */
  function refresh(key: string, load: () => Promise<T>) {
    if (loading.has(key)) return
    loadOnce(key, load).catch(() => {})
  }

  return {
    async get(
      key: string,
      ttlMs: number,
      load: () => Promise<T>,
      options: TtlCacheOptions = {},
    ): Promise<T> {
      if (ttlMs <= 0) return load()
      const now = Date.now()
      const hit = entries.get(key)
      if (hit && now - hit.at < ttlMs) return structuredClone(hit.value)
      const staleOk = (at: number) =>
        options.maxStaleMs === undefined || now - at < ttlMs + options.maxStaleMs
      if (hit && options.staleWhileRevalidate && staleOk(hit.at)) {
        refresh(key, load)
        return structuredClone(hit.value)
      }
      return structuredClone(await loadOnce(key, load))
    },
    clear() {
      entries.clear()
    },
  }
}
