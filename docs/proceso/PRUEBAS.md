# Pruebas: cómo correrlas

> **En corto:** corre solo las pruebas de lo que tocas (`npm run test:afectado`), con una base propia y dos trabajadores; la suite completa se corre una sola vez, aislada, antes de integrar.
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md)

Suites: API y web con vitest (la API contra PostgreSQL real, la web con happy-dom), `packages/contracts` con vitest, `apps/ai` y `apps/stt` con pytest. Las pruebas viven en `tests/` de cada app o paquete (misma estructura que `src/`, ayudantes en `tests/support/`). Parámetros habituales: `--maxWorkers=2`, una base propia (`TEST_DATABASE_NAME=inmobiliaria_<tuyo>_test`) y una suite a la vez: la suite completa en paralelo satura la máquina.

## Cómo se prepara la base de la API (molde)

`apps/api/tests/support/db/global-setup.ts` + `molde.ts` + `urls.ts`:

1. Un **molde** `inmobiliaria_molde_<huella>_test` ya migrado y sembrado. La huella (sha256 de las migraciones, el seed, el migrador y `molde.ts`) va en el nombre: si cambia algo, se crea un molde nuevo solo (se construye con otro nombre y se renombra al terminar; un `advisory lock` evita que dos ejecuciones lo creen a la vez).
2. Por cada trabajador de vitest (`maxWorkers`, 2 por omisión) se clona el molde con `CREATE DATABASE … TEMPLATE …`: trabajador 1 = `TEST_DATABASE_NAME`, trabajador N = `<nombre>_wN_test`. Tras clonar se repite el bootstrap (idempotente) para fijar los topes por rol (`ALTER ROLE … IN DATABASE` no se copia con la plantilla).
3. Las pruebas piden sus URL con `urls()` (`tests/support/db/helpers.ts`), que devuelve las de la base del trabajador actual (`VITEST_POOL_ID`). **No uses `inject('dbUrls')` directamente**; si necesitas una variable local llamada `urls`, importa `urls as urlsDelTrabajador`.
4. Al terminar se borran las copias; **el molde se conserva**. La primera ejecución tras cambiar migraciones o seed tarda ~40 s más.

Moldes viejos (cuando nadie corra pruebas): `SELECT datname FROM pg_database WHERE datname LIKE 'inmobiliaria\_molde\_%'` y `DROP DATABASE` de los que no sean de la huella actual.

## Correr solo lo afectado

```bash
npm run test:afectado                 # lo que cambiaste respecto a origin/main + sin confirmar
npm run test:afectado -- --dry        # solo muestra qué correría
node scripts/test-afectado.mjs --base=HEAD~1    # contra otra referencia
```

`scripts/test-afectado.mjs` calcula los archivos cambiados y, por espacio de trabajo: `apps/api`, `apps/web` y `packages/contracts` usan `vitest related --run --maxWorkers=2` (sigue el grafo de imports; la API usa `TEST_DATABASE_NAME=inmobiliaria_<rama>_test` salvo que lo definas); `apps/ai` y `apps/stt` usan `uv run pytest` con las pruebas modificadas y las que mencionan el módulo cambiado (si no hay, toda `tests/`). Los cambios de configuración de vitest/Vite, dependencias o migraciones/seed **no** se detectan por imports: corre los archivos relevantes a mano o la suite completa.

## Informe por archivo

```bash
cd apps/api && TEST_DATABASE_NAME=inmobiliaria_<tuyo>_test npx vitest run --maxWorkers=2 --reporter=json --outputFile=/ruta/api.json
node scripts/pruebas-informe.mjs /ruta/api.json 20      # totales + los 20 más lentos (tabla Markdown)
cd apps/ai && uv run pytest --durations=25 -q            # IA
```

## Trampas que dieron pruebas intermitentes

- **Reloj congelado contra la hora de la base.** `t.clock.set(…)` congela la hora de la app, pero las columnas con `defaultNow()` (`outbox_events.available_at`, `webhook_deliveries.next_attempt_at`) usan la hora real de Postgres: toma la hora justo antes de la consulta que compara.
- **Etiquetas aleatorias con dígitos en búsquedas.** La búsqueda de leads también busca dígitos en los teléfonos: para filtrar por `search` usa etiquetas solo de letras.
- **Estado derivado por efecto.** Si la interfaz fija algo en un `useEffect` tras pintar, un evento en ese instante ve el valor viejo: derívalo en el render (ver `tests/features/maps/address-city.test.tsx`).

## CI pública (GitHub Actions)

`.github/workflows/ci.yml` corre en cada pull request y en los push a `main`, `feat/**`, `fix/**`, `chore/**` y `refactor/**`. El trabajo `gate` levanta un PostgreSQL efímero (`pgvector`), instala dependencias (`npm ci`, `uv sync`) y corre `npm run gate:static`, `gate:test` y `gate:audit`; si pasa, construye (sin publicar) las imágenes `api`, `media`, `web` y `ai`. Para reproducirlo en local: `npm ci`, `cd apps/ai && uv sync --frozen` y los tres `gate:*` con `DATABASE_*` apuntando a un PostgreSQL con `pgvector`. En un fork funciona sin configurar secretos.
