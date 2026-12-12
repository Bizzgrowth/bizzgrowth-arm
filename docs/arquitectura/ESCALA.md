# Escala y dimensionamiento

> **En corto:** cómo está preparada la API y PostgreSQL para volumen, qué configuración de base trae `compose.yaml`, para qué sirve Redis, qué datos se purgan y cómo medir en tu propio entorno.
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md)

Las herramientas para generar volumen y medir están en `scripts/carga/` (ver su `README.md`).

## 1. Principios de rendimiento

- **Índices alineados con filtro y orden.** La RLS fija el tenant con `(SELECT app_tenant_id())`, un *initplan* evaluado una vez por consulta: el planificador no conoce el tenant y estima un promedio. Los índices de listados cubren el `ORDER BY` completo (incluido el `id` de desempate y el orden de nulos) para que la lectura en orden con `LIMIT` gane siempre. Lista en [BASE-DE-DATOS](BASE-DE-DATOS.md) §4.
- **Paginación con «deferred join».** La página se resuelve con una subconsulta de ids sobre una sola tabla y lo demás (insignias, fotos, JOIN) solo para esas filas: una página profunda cuesta casi lo mismo que la primera. El historial de mensajes usa cursor (`before`). `PAGE_SIZE_MAX = 100` (monitor, calendario y mapa 500; tablero 200 por columna).
- **Tablero de leads:** un `LATERAL` por estado sobre el índice `(tenant_id, status, last_contact_at, id)`. **Estadísticas:** una pasada con `GROUPING SETS` y caché por tenant (`DASHBOARD_STATS_CACHE_SECONDS`, 0 = sin caché).
- **Portal y catálogo público:** la política de `app_public` evita una subconsulta por fila; «tiene fotos» es la columna `properties.has_public_image` (triggers); los índices parciales llevan como predicado la condición completa de «publicable»; las facetas se guardan por alcance (`PUBLIC_FACETS_CACHE_SECONDS`) con *stale-while-revalidate*.

## 2. Topes y protección

- `statement_timeout` por rol, en la base que migra (`ALTER ROLE … IN DATABASE`): `app_user` 30 s más `idle_in_transaction_session_timeout` 60 s; `app_admin` 5 min; `inmo_owner` sin tope (migraciones). Una operación larga como `app_user` (p. ej. importación masiva) debe ir por lotes.
- La retención (mantenimiento `cleanup`) borra por lotes de 5 000 filas en transacciones cortas.

## 3. PostgreSQL en producción (`infra/docker/compose.yaml`)

Ajustes conservadores para un contenedor de 1 GB (`mem_limit: 1g`) en un servidor compartido; el valor vigente está en el `command` del servicio `db`. Lo esencial: `shared_buffers` 256MB (25 %), `effective_cache_size` 640MB, `work_mem` 8MB (~30 conexiones activas), `maintenance_work_mem` 128MB, `random_page_cost` 1.1 y `effective_io_concurrency` 200 (SSD), `jit` off (en consultas cortas compilar cuesta más que ejecutar), `wal_compression` lz4, `max_wal_size` 2GB, `log_min_duration_statement` 1000, `track_io_timing` on y `shm_size` 256m. Con más memoria, sube `mem_limit`, `shared_buffers` y `effective_cache_size` en proporción (se aplica al recrear `db`).

## 4. Retención y búsqueda de texto

Retención (mantenimiento `cleanup`): `inbound_dedup`, `outbox_events` y `monitor_process_logs` se purgan por lotes (`JOB_MONITOR_LOG_RETENTION_DAYS`, 90 por defecto). `audit_log` no se purga solo: el plazo lo define cada operador según su normativa (si crece mucho, particionar por mes). `notification_logs`, `consent_records`, `data_subject_requests` y `messages` no se purgan; la supresión por titular de la Ley 1581 sí borra los mensajes.

### 4.7 Búsquedas `%texto%` bajo RLS

Un predicado del usuario solo entra a un índice si todas sus funciones son `LEAKPROOF`, y `ILIKE`, `unaccent` y `||` no lo son (marcarlas `LEAKPROOF` filtraría datos de otras inmobiliarias). Por eso se usan columnas **generadas** `search_text` (campos unidos por `chr(31)`, normalizados con `search_normalize(t)` = `unaccent(lower(t))`) y `LIKE` contra un patrón calculado una vez (`search_like_pattern`). En leads y propietarios la columna va al final del índice del listado (*Index Only Scan*); las propiedades guardan aparte `search_address` (solo panel). Las columnas `search_*` no están en el esquema Drizzle; `app_public` solo lee `search_text` de propiedades. Código: `db/ops/text-search.ts`; prueba: `tests/db/ops/text-search.test.ts`. El costo sigue siendo lineal en el tamaño del tenant; si el portal crece mucho, las opciones son una función `LEAKPROOF` propia con GIN de trigramas o un motor de búsqueda aparte.

## 5. Redis: limitador, bloqueos y contadores

Controles relacionados: `docs/seguridad/CONTROLES.md` §6.1. **Qué va a Redis:** las cubetas del limitador (`ip`, `tenant`, `auth`, `apikey:*`, `bot:*`, `costly:*`, formularios públicos y `ba:*` de Better Auth), los bloqueos por intentos (login; 2FA), las marcas anti-replay del TOTP y los contadores con TTL (`lib/redis/ttl-counters.ts`). Nada de negocio: si Redis desaparece no se pierde ningún dato. Sin Redis cada petición haría 2–3 `INSERT … ON CONFLICT` en `rate_limit_buckets` en la misma base que atiende a los clientes; en Redis cada operación es un script Lua atómico.

- **Despliegue:** imagen `redis` oficial sin modificar (licencia de Redis 8: AGPLv3/RSALv2/SSPLv1), servicio interno solo en la red `privada`, con contraseña (secreto `redis_password`) y ACL `-@dangerous`. Sin persistencia (`--save "" --appendonly no`), `maxmemory 64mb` con `volatile-ttl`, contenedor de 128 MB.
- **Cliente:** `ioredis` con `enableOfflineQueue: false`, `commandTimeout` y reconexión con espera creciente.
- **Caída:** respaldo inmediato en PostgreSQL por operación; `/health` muestra `redis: degradado`.

**Límites:** global por IP 120/min (IPv6 por /64) · por inmobiliaria 600/min · `/auth/*` 10/min por IP · operaciones costosas (`middleware/costly-limit.ts`) · formularios públicos (`modules/public/abuse.ts`) · login: 5 fallos por cuenta / 20 por IP → bloqueo de 1, 2, 4… min hasta 1 h · 2FA: 5 fallos por usuario y 20 TOTP / 10 recuperación por IP en 1 h → igual; anti-replay 120 s.

## 6. Riesgos al migrar una base grande

- El migrador de Drizzle aplica todas las migraciones pendientes en **una sola transacción**: las que crean muchos índices o agregan columnas bloquean escrituras mientras corren.
- `CREATE INDEX CONCURRENTLY` no puede ir en una transacción: en una base grande, crea antes los índices a mano con `CONCURRENTLY` (mismos nombres y definiciones) y deja la migración con `CREATE INDEX IF NOT EXISTS`.
- Las columnas generadas `STORED` (`search_text`) reescriben `leads`, `owners`, `properties` y `escalations` con bloqueo exclusivo: hazlo en una ventana de mantenimiento y luego `VACUUM ANALYZE`.

## 7. Cómo medir en tu entorno

Sigue `scripts/carga/README.md`: `npx tsx scripts/carga/generar.ts` crea una base aparte `inmobiliaria_carga` con volumen realista (`--escala=0.05` para una prueba rápida); `scripts/carga/medir.ts` llama al mismo servicio que cada ruta HTTP y repite cada consulta con `EXPLAIN (ANALYZE, BUFFERS)`; `medir-busquedas.ts` mide las búsquedas por texto y `scripts/carga/k6/` trae los escenarios HTTP con usuarios simultáneos. Mide con la configuración de PostgreSQL de producción (§3, sobre todo `jit = off`).
