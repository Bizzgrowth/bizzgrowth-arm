import { ok } from '@inmobiliaria/contracts'
import type { Context } from 'hono'
import type postgres from 'postgres'
import type { AppEnv } from '../../context'
import type { Logger } from '../../lib/logger'
import { createTtlCache } from '../../lib/ttl-cache'
import { PUBLIC_CATALOG_CHANNEL } from '../../realtime/hub'
import { clearFacetsCache } from './facets'

/*
 * Micro-caché en memoria de las LECTURAS públicas
 * (inicio, listados, mapa, catálogo y ficha). No dependen de la sesión ni de quién pide: todos
 * los visitantes que piden lo mismo en la misma ventana reciben el mismo JSON, ya serializado
 * (ni consulta ni `JSON.stringify` por petición), y con varias peticiones simultáneas solo una
 * consulta a la base (ttl-cache: una carga por clave).
 *
 * Frescura ("lo que deja de estar activo desaparece en ≤ 60 s"): la edad máxima en el
 * servidor (PUBLIC_RESPONSE_CACHE_SECONDS) + la del navegador/CDN (PUBLIC_CACHE: max-age +
 * stale-while-revalidate) no pasan de 60 s. además, cuando una propiedad cambia (panel,
 * moderación, respuesta del propietario) el NOTIFY `public_catalog` la vacía AL INSTANTE: un
 * visitante nuevo ya no la ve (el navegador de quien ya la tenía puede tardar su max-age). Los errores (404 de un inmueble que dejó de estar
 * activo, 5xx) nunca se guardan. Una réplica = una caché; con varias, cada una la suya (Redis:
 * ).
 */

/** Entradas como máximo (≈ 20–60 KB cada una: < 30 MB en el peor caso). */
const MAX_ENTRIES = 600

const bodies = createTtlCache<string>(MAX_ENTRIES)

/** Clave estable de una consulta validada (orden de claves fijo, sin `undefined`). */
export function cacheKey(scope: string, query: Record<string, unknown> = {}): string {
  const parts = Object.keys(query)
    .filter((k) => query[k] !== undefined)
    .sort()
    .map((k) => `${k}=${JSON.stringify(query[k])}`)
  return `${scope}?${parts.join('&')}`
}

/**
 * Responde `{ success: true, data }` desde la micro-caché (o lo carga y lo guarda) con la
 * cabecera de caché pública indicada. `ttlSeconds` = edad MÁXIMA de lo que se entrega: la mitad
 * fresca y la otra mitad *stale-while-revalidate* (se entrega lo guardado y UNA recarga corre
 * aparte; nadie espera la consulta salvo la primera vez o si la clave lleva más de `ttlSeconds`
 * sin pedirse). Las cargas abren su propia transacción (`withPublicCatalog`). 0 = sin caché.
 */
export async function cachedPublicJson(
  c: Context<AppEnv>,
  key: string,
  ttlSeconds: number,
  cacheControl: string,
  load: () => Promise<unknown>,
) {
  const half = (ttlSeconds * 1000) / 2
  const body = await bodies.get(key, half, async () => JSON.stringify(ok(await load())), {
    staleWhileRevalidate: true,
    maxStaleMs: half,
  })
  c.header('Cache-Control', cacheControl)
  return c.body(body, 200, { 'Content-Type': 'application/json' })
}

/** Solo pruebas: vacía la micro-caché. */
export function clearPublicResponseCache() {
  bodies.clear()
}

/** Vacía todo lo cacheado del portal en este proceso (respuestas y facetas). */
export function invalidatePublicCatalog() {
  bodies.clear()
  clearFacetsCache()
}

/**
 * escucha `public_catalog` (lo emite `publishEvent` en la transacción del cambio) y vacía
 * la micro-caché. Sin conexión, la caché sigue acotada por su TTL (nunca impide arrancar).
 */
export function listenPublicCatalogChanges(sqlClient: postgres.Sql, logger: Logger) {
  sqlClient
    .listen(PUBLIC_CATALOG_CHANNEL, () => invalidatePublicCatalog())
    .catch((err: unknown) =>
      logger.warn({ err }, 'sin LISTEN de public_catalog: la caché pública solo caduca por TTL'),
    )
}
