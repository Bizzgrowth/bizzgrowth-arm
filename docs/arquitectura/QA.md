# QA: conformidad de contratos y pruebas E2E

> **En corto:** conformidad de contratos por actor, E2E multi-negocio con Playwright y el banco de escenarios del Empleado IA con IA real.
> **Diagrama:** [flujo del Empleado IA](../diagramas/flujo-empleado-ia.md)

| Capa | Qué asegura | Dónde | Cómo se corre |
|---|---|---|---|
| Conformidad de contratos | Toda respuesta GET de la API cumple su esquema de `packages/contracts` para cada actor | `apps/api/tests/security/contracts-conformance.int.test.ts` + `apps/api/tests/support/route-contracts.ts` | test de integración |
| E2E multi-tenant | Flujos reales en el navegador, con 2 inmobiliarias y 3 roles | `apps/e2e/` (Playwright) | `npm run e2e` (stack aislado propio) |
| Banco del Empleado IA con IA REAL | Conversaciones de clientes y del copiloto por el pipeline real con el modelo real | `apps/api/tests/qa/` (fuera de la GATE) | `npm run qa:empleado`; guía en [QA-EMPLEADO-IA](../proceso/QA-EMPLEADO-IA.md) |

## 1. Conformidad de contratos

```bash
cd apps/api && TEST_DATABASE_NAME=inmobiliaria_<tuyo>_test \
  npx vitest run tests/security/contracts-conformance.int.test.ts --maxWorkers=2
```

Recorre **todas** las rutas `GET` de `/v1`, `/public` y `/health` con los datos del seed y cada actor (admin, agent, read_only, API key `read` / `write`; las públicas, sin credencial). Para cada 2xx comprueba: sobre exacto `{ success: true, data }` (salvo `/v1/openapi.json`); `data` cumple el esquema **sin campos sin declarar**; paginación coherente; redacción por rol (read_only y API key `read` nunca reciben teléfonos/correos en claro; el asesor no ve `webhookUrl`/`externalId`/`lastError` de los canales); la API key cumple además el contrato **público** (`PUBLIC_API_OPERATIONS`); y que la respuesta nunca contiene el id de la otra inmobiliaria.

El **mapa obligatorio ruta → esquema** está en `apps/api/tests/support/route-contracts.ts`: una ruta GET nueva sin entrada hace fallar el test, y una entrada de una ruta que ya no existe también. Tipos de entrada: `json` (esquema de `data`, `paginated`, `query` mínima, `no2xx` con el motivo), `stream` (SSE) y `protocol` (tus). Cada ruta debe responder 2xx al menos una vez: añade datos al seed o declara `no2xx`. Sin red: `GEO_ENABLED=false` y la IA en un puerto cerrado.

## 2. E2E multi-tenant

```bash
npm run e2e                       # levanta el stack aislado, corre todo y lo detiene
npm run e2e -- tests/portal.spec.ts   # un archivo
E2E_SKIP_BUILD=1 npm run e2e      # reutiliza apps/web/dist
npm run e2e:stack:up              # deja el stack arriba para depurar…
E2E_EXTERNAL_STACK=1 npm run e2e  # …y corre contra él sin levantarlo ni bajarlo
npm run e2e:stack:down            # mata API y web (por PID) y detiene los contenedores
```

`npm run gate:e2e` es lo mismo que `npm run e2e`. **No está dentro de `npm run gate`**: necesita Docker, los puertos 18370-18372 libres y tarda varios minutos; córrelo antes de integrar cambios de UI.

### Stack aislado (`apps/e2e/stack/stack.ts`)

Nada se comparte con tu stack de desarrollo: PostgreSQL en Docker (proyecto `inmo-e2e`, `127.0.0.1:18370`, datos en tmpfs: cada `up` empieza vacío); migraciones + seed desde el host (2 inmobiliarias × 3 roles); servicio `media` en Docker (`inmo-e2e-media-1`); API en el host (`:18371`, secretos aleatorios, sin IA, geocodificación ni correo, rate limit apagado); web (`:18372`, `vite build` + `vite preview` con el mismo proxy y cabeceras de seguridad que Caddy).

- Procesos: PID en `<tmp>/inmo-e2e/state.json` (se matan solo por ese PID); logs en `<tmp>/inmo-e2e/logs/*.log`. Bajar NO borra nada; para eliminar contenedores y almacenamiento: `E2E_PURGE=1 npm run e2e:stack:down`.
- Puertos: `E2E_DB_PORT`, `E2E_API_PORT`, `E2E_WEB_PORT`. **Varios stacks a la vez**: `E2E_PROJECT=<nombre>` cambia el proyecto de Compose y la carpeta temporal.
- Datos extra: `stack/platform-seed.ts` (`superadmin@plataforma-e2e.test`, cuyo TOTP guarda la primera prueba en `<tmp>/<proyecto>/platform-totp.txt`, y la inmobiliaria **Nueva Inmobiliaria E2E**), `stack/extra-users.ts` y `stack/appointments-seed.ts`.
- Chromium: el de la versión fijada de `@playwright/test`; otro con `E2E_CHROMIUM_PATH`. Siempre headless.

### Flujos cubiertos (`apps/e2e/tests/`)

- `auth-navigation`: login de los 6 usuarios, recorrido de todos los módulos sin errores de consola, logout y paridad de permisos por rol. `crud`: propiedad con foto (tus + media) → portal → **Vendida** → desaparece; lead, cita y escalación con adjunto.
- `portal*` (4 archivos): búsqueda, filtros, ocultos nunca visibles, ficha, contacto, hidratación, Guardados, Compartir, Similares y Vistos.
- `a11y-panel`, `a11y-public`: axe-core (WCAG 2.2 A/AA) a 1440 y 390 px, claro y oscuro; falla con violaciones serias o críticas (`A11Y_REPORT=<archivo.jsonl>` guarda todas). `theme`, `layout-alignment`, `console-health`: tema, alineación y salud de consola.
- `moderation`, `lead-merge`, `lead-review`, `isolation` (ids de otra inmobiliaria = mismo 404 que uno inexistente), `dashboard`, `legal-consent`, `appointments`.
- **Errores de consola**: la fixture `consoleGuard` hace fallar la prueba ante cualquier `console.error` o excepción no capturada (solo se ignoran las teselas del mapa; `consoleGuard.allow(/…/)` declara esperados).
- **Fallos**: captura y traza en `apps/e2e/test-results/`; informe en `apps/e2e/playwright-report/` (`npx playwright show-report`).
- **Selectores**: siempre por rol y nombre accesible, nunca por clases; si no se puede, es un defecto de accesibilidad. Los del portal: `apps/e2e/tests/support/portal.ts`.

### Limitaciones conocidas

- `crud.spec.ts` necesita que la imagen de `media` traiga el modelo de moderación (`MODERATION_MODEL_PATH`); `E2E_MEDIA_IMAGE` permite una imagen propia.
- Portal: un clic ANTES de hidratar una isla se pierde; la prueba espera `data-hydrated="true"`.
- Los límites anti-abuso de «Publica con nosotros» no se ejercen en E2E (limitador apagado): los cubren las pruebas de la API.
- Las respuestas públicas se cachean 10 s en la API y 30 s en el navegador (+20 s `stale-while-revalidate`): un inmueble recién vendido puede verse hasta 1 minuto. Por diseño.
