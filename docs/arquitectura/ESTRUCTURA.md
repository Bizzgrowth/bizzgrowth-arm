# Estructura del monorepo

> **En corto:** monorepo con npm workspaces; todo corre en Docker, sin Supabase. Tres apps de
> producto (`web`, `api`, `ai`), la transcripción propia (`stt`), un worker de medios (`media`, mismo
> código que la API) y los contratos compartidos. **Diagrama:** [arquitectura](../diagramas/arquitectura.md).

```
apps/
  api/        API Node 24 + Hono + Drizzle (puerto 4100); jobs pg-boss y worker `media`
  web/        SPA React 19 + Vite 8 (puerto 5180 en dev; Caddy en prod)
  ai/         Servicio de IA Python 3.13 + FastAPI (interno, puerto 4200)
  stt/        Transcripción propia con faster-whisper (interno)
  e2e/        Pruebas E2E con Playwright contra un stack aislado (ver docs/arquitectura/QA.md)
packages/
  contracts/  Esquemas Zod, tipos, matriz de permisos y permiso de cada ruta (web <-> api)
infra/
  docker/     Dockerfiles, Caddyfile, compose.dev.yaml, compose.yaml (prod), mapa/,
              respaldos/, respaldo-externo/, searxng/, .env.example
scripts/      estructura.mjs, audit.mjs, pip-audit.mjs, vigilar.sh, rotar-secretos.sh,
              secretos-a-docker.sh, setup-env.mjs, test-afectado.mjs, pruebas-informe.mjs,
              demo-videos.mjs, carga/ (pruebas de escala)
docs/         Documentación: ver docs/README.md (mapa)
```

## Módulos y responsabilidad

| Módulo | Responsabilidad | Notas |
|---|---|---|
| `apps/api` | Toda la lógica de negocio, auth, multi-tenancy (RLS), integraciones, jobs, webhooks, SSE | Rutas en la raíz (`/health`, ...); el prefijo `/api` lo aplica el proxy (Vite en dev, Caddy en prod) |
| `apps/api/src/config` | Validación de entorno con Zod (fail-fast solo del núcleo) | `env.ts` |
| `apps/api/src/modules` | Un directorio por dominio: `routes`, `service`, `repo`, `mappers` (referencia: `properties`) | Ver `docs/arquitectura/API.md` |
| `apps/api/src/integrations` | WhatsApp (Evolution/Meta/Twilio), Instagram/Messenger (`meta-messaging`), correo, storage, IA, Wasi, Notion (Stripe vive en `modules/billing`) | Se activan solo con sus variables |
| `apps/api/src/jobs` | Tareas con pg-boss (outbox, automatizaciones, mantenimiento) | `jobs/automations/` |
| `apps/api/src/auth`, `security` | Better Auth (argon2id, 2FA, políticas de cuenta); generador de `PERMISOS.md` | |
| `apps/api/src/cli` | CLI de operación incluida en la imagen (`rotar-secretos`) | `dist/rotar-secretos.mjs` |
| `apps/api/src/media-worker` | Servicio `media`: convierte fotos (libvips) y videos (ffmpeg) de las colas `media-*` | Imagen propia `Dockerfile.media`, bundle `tsdown.media.config.ts`; ver `MULTIMEDIA.md` |
| `apps/api/src/realtime` | SSE con `LISTEN/NOTIFY` | |
| `apps/api/src/db` | Cliente, esquema Drizzle, migraciones, RLS, seed | Ver `docs/arquitectura/BASE-DE-DATOS.md` |
| `apps/api/src/middleware`, `lib` | Request-id, log, errores uniformes; utilidades | |
| `apps/web` | Interfaz de usuario en español (TanStack Router/Query, Tailwind 4, motion) | `routes/`, `features/`, `components/{ui,shared}`, `lib/`, `motion/`, `styles/` |
| `apps/e2e` | Playwright (specs en `tests/`, stack aislado `inmo-e2e` en `stack/`) | Fuera de la GATE: `npm run e2e` |
| `apps/ai` | Agente Gemini, multimodal, embeddings. Sin estado y sin acceso a BD: usa la API por M2M | `agent/`, `tools/`, `multimodal/`, `tests/`; rutas internas protegidas con `X-Internal-Token` |
| `apps/stt` | Transcripción propia de notas de voz: FastAPI + faster-whisper en CPU (int8). Sin estado, solo red interna; solo la llama `apps/ai` | `stt/` (config, audio, confidence, engine, main, download, bench), `tests/`; mismo `X-Internal-Token` |
| `packages/contracts` | Fuente única de tipos y formas de respuesta: `ApiOk<T>` y `ApiError` | Consumido por api y web |
| `infra/docker` | Imágenes multi-stage mínimas y composiciones dev/prod | Ver abajo |
| Servicio `proxy` (en `compose.yaml`) | Caddy con HTTPS automático: único servicio que escucha en Internet (80 y 443) y reenvía a `web:8080` | Variable `DOMINIO` (el dominio debe apuntar al servidor); certificados en los volúmenes `proxy_data` y `proxy_config`. Si ya tienes otro proxy, no lo uses |

## Flujo de peticiones

- Navegador -> `proxy` (HTTPS, solo prod) -> `web` (Caddy en prod / Vite en dev) -> `/api/*` se reenvía a `api` quitando el prefijo.
- `api` -> `db` (PostgreSQL 18 + pgvector) y `api` -> `ai` (token interno). `ai` -> `api` solo por la
  pasarela de herramientas `/internal/bot/*`; `ai` -> `stt` para las notas de voz.
- Los trabajos (cola, cron y outbox de pg-boss) corren dentro del proceso de la `api`; las colas
  `media-*` las consume el servicio `media`.
- Contrato de respuesta uniforme: `{ success: true, data }` o `{ success: false, error: { code, message, details? } }`.

## Puertos de desarrollo (solo 127.0.0.1)

| Servicio | Puerto |
|---|---|
| web | 5180 |
| api | 4100 |
| ai | 4200 |
| media (salud, solo red interna) | 4300 |
| db | 5440 |
| mailpit (UI / SMTP) | 8026 / 1026 |
| web-preview (perfil `preview`, build de producción) | 5181 |
| tiles / photon (perfil `mapa`) | 5182 / 2322 |
| evolution (perfil `evolution`) | 8085 |

> Si 5180 o 5440 están ocupados en tu máquina, usa un override local no versionado
> `infra/docker/compose.dev.local.yaml` con otros puertos.

## Comandos (raíz)

| Comando | Qué hace |
|---|---|
| `npm run dev` | Levanta el stack de desarrollo con Docker (en primer plano) |
| `npm run dev:refresh` | Tras cambiar dependencias o migraciones: deps + migrate + recrear api/media/web/ai |
| `npm run dev:seed` | Re-siembra dentro del contenedor `api` de desarrollo (idempotente) |
| `npm run dev:demo-videos` | Descarga los videos de ejemplo de Mixkit (no versionados) y los sube por la API a las propiedades del seed (`docs/datos-demo/VIDEOS.md`) |
| `npm run setup:env` | Genera los `.env` con secretos nuevos (solo si aún no tienes `.env`) |
| `npm run preview` | Build de producción de la web en el perfil `preview` (5181) |
| `npm run gate:static` | `scripts/estructura.mjs` + Biome + typecheck de los workspaces TS + ruff |
| `npm run gate:test` | Vitest en todos los workspaces + pytest de `apps/ai` y `apps/stt` |
| `npm run gate:audit` | `scripts/audit.mjs` (`npm audit` con excepciones documentadas y con caducidad) + `pip-audit` de `apps/ai` y `apps/stt` |
| `npm run gate:build` | Construye las 6 imágenes de producción (api, media, web, ai, stt, respaldos) |
| `npm run gate` | Todo lo anterior (la suite completa; tarda) |
| `npm run e2e` | Playwright (`apps/e2e`), fuera de la GATE; `e2e:stack:up` / `e2e:stack:down` |
| `npm run plataforma:admin` | Concede el rol de superadministrador de la plataforma (en el servidor: `node dist/platform-admin.mjs`) |
| `npm run db:migrate` | Roles + extensiones (si hay superusuario) y migraciones Drizzle (ver `BASE-DE-DATOS.md`) |
| `npm run db:seed` | Datos de desarrollo idempotentes (2 tenants; usuarios en `apps/api/src/db/seed/README.md`) |
| `npm run db:generate` | Genera una migración desde `apps/api/src/db/schema` |

## Construcción

- TypeScript 7 (compilador nativo) para `tsc` en todos los workspaces.
- Bundle de la API con **tsdown**: `dist/index.mjs` + `dist/migrate.mjs` (más las CLI `dist/platform-admin.mjs` y `dist/rotar-secretos.mjs`) AUTOCONTENIDOS (todas las dependencias y `@inmobiliaria/contracts` incrustadas, por eso es `devDependency` de la API). Solo los paquetes nativos de `API_EXTERNALS` (`apps/api/tsdown.config.ts`, hoy `@node-rs/argon2`) quedan externos; la imagen instala únicamente esos, verificados contra el lockfile (`infra/docker/prod-deps.mjs`).
- `overrides` en el `package.json` raíz fuerza `esbuild` dentro de `@esbuild-kit/core-utils` (dependencia transitiva de drizzle-kit).
- El `.env` real de cada servicio no se versiona; cada variable está documentada en su `.env.example`.
