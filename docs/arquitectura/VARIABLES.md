# Variables de entorno (fuente única)

> **En corto:** lista de variables de entorno que lee el código, por servicio; si no está aquí, no se usa.
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md)

Los `.env.example` de cada módulo (`infra/docker/`, `apps/api/`, `apps/ai/`, `apps/web/`, `apps/stt/`) siguen el
mismo orden y comentan cada variable. El esquema de la API está en `apps/api/src/config/env.ts`.

- **Es variable** lo que cambia por entorno: secretos, URLs/puertos/orígenes, nivel de log, proxies de confianza,
  credenciales de integraciones e interruptores de desarrollo, pruebas y rotación.
- **Es constante** (`apps/api/src/config/constants.ts`, `apps/ai/app/constants.py`): perillas internas que ningún
  servidor cambia (tiempos, reintentos, retenciones, límites). Las pruebas las cambian por parámetro
  (`loadEnv(fuente, { CONSTANTE: valor })`, `buildIntApp(env, { constants })`).
- La API y la IA avisan al arrancar si un `.env` trae variables que ya no se leen.

Leyenda: **O** = obligatoria (sin ella no arranca), **o** = opcional (entre paréntesis, el valor por defecto).
Las variables secretas admiten `_FILE` (§0).

## 0. Secretos como archivo (`NOMBRE_FILE`)

Toda variable de la lista siguiente se puede dar como `NOMBRE_FILE=/ruta/al/archivo`: si existe, se lee el
archivo (sin el salto de línea final) y **gana** sobre `NOMBRE`. Un archivo ilegible detiene el arranque con un
error que nombra la variable y la ruta (nunca el valor). Procedimiento y rotación: `docs/seguridad/SECRETOS.md`.

- **API y `media`**: la lista cerrada está en `apps/api/src/config/secret-files.ts` (`SECRET_ENV_NAMES`: URLs de
  base de datos, `REDIS_URL`, secretos de Better Auth y de cifrado con sus `_PREVIOUS`, `MEDIA_URL_SECRET`,
  `AI_INTERNAL_TOKEN`, `API_SERVICE_KEY`, `EVOLUTION_API_KEY`, `SMTP_PASS`, secretos de Meta/Instagram,
  `CAPTCHA_SECRET_KEY`, claves de proveedores de IA, Twilio, Stripe, S3, Wasi y Notion). `compose.yaml` solo
  cablea los que usa hoy (`SECRETOS.md` §3).
- **IA** (`apps/ai/app/config.py`): `AI_INTERNAL_TOKEN`, `API_SERVICE_KEY` y las claves de proveedores.
- **Otros servicios**: `respaldos` (`PGPASSWORD_FILE`), `respaldo-externo` (`RESPALDO_EXT_*_FILE`), PostgreSQL
  (`POSTGRES_PASSWORD_FILE`), Redis (`/run/secrets/redis_password`) y Evolution (su entrypoint exporta
  `AUTHENTICATION_API_KEY` y `DATABASE_CONNECTION_URI` desde archivos).
- **Producción (`compose.yaml`)**: las contraseñas de roles, Redis y Evolution NO se leen del `.env` para armar
  URLs: son los secretos `database_*_url` y `redis_url` (archivos en `SECRETS_DIR`, por defecto `<repo>/secrets`,
  grupo `SECRETS_GID` 10100). Desarrollo no cambia (`compose.dev.yaml`).

## 1. Docker Compose (`infra/docker/.env`)

| Variable | O/o | Para qué |
|---|---|---|
| `DOMINIO` | o | Dominio público del servicio `proxy` (HTTPS automático); vacío = `localhost` |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | O | Superusuario y base de PostgreSQL |
| `INMO_OWNER_PASSWORD`, `APP_USER_PASSWORD`, `APP_ADMIN_PASSWORD` | O | Contraseñas de los roles (arman las URL de cada servicio) |
| `APP_MEDIA_PASSWORD`, `REDIS_PASSWORD` | O en prod | Rol `app_media` (dev: la de app_admin) y Redis propio (dev: vacía) |
| `WEB_PORT`, `IMAGE_TAG` | o (8090, `local`) | Puerto 127.0.0.1 de la web (Caddy) y etiqueta de las imágenes |
| `PUBLIC_SITE_URL` | o | Valor de `VITE_PUBLIC_SITE_URL` al construir la imagen web (p. ej. `https://tu-dominio.com`) |
| `CADDY_TRUSTED_PROXIES` | o (`private_ranges`) | Proxies cuyo `X-Forwarded-For` se cree |
| `CADDY_CLIENT_IP_HEADERS` | o (`X-Forwarded-For`) | Cabecera de la IP real; `CF-Connecting-IP X-Forwarded-For` SOLO con Cloudflare delante y el origen cerrado al CDN |
| `CSP_SCRIPT_SRC_EXTRA`, `CSP_CONNECT_SRC_EXTRA`, `CSP_FRAME_SRC` | o (script y frame: `https://challenges.cloudflare.com`) | Orígenes extra de la CSP (Turnstile por defecto) |
| `MEDIA_LOG_LEVEL`, `MEDIA_STORAGE_DRIVER` | o (info, local) | `LOG_LEVEL` y `STORAGE_DRIVER` de `media` (S3: §6) |
| `COMPOSE_PROFILES` | o | Perfiles encendidos; `evolution` levanta el Evolution propio (WhatsApp por QR). Vacía = sin Evolution |
| `EVOLUTION_API_KEY`, `EVOLUTION_DB_PASSWORD` | O con el perfil `evolution` | Clave global del Evolution propio (a `evolution` y a la API; `openssl rand -hex 32`) y contraseña de su base |
| `EVOLUTION_AUTHENTICATION_API_KEY` | o | Clave del Evolution del perfil `evolution` de desarrollo |
| `SEARXNG_SECRET` | o (O para «Búsqueda en internet») | `secret_key` del buscador del copiloto (en producción, secreto `searxng_secret`); vacía = buscador en espera |
| `MAPA_BBOX` | o | Recorte del mapa en desarrollo |
| `STT_MODEL`, `STT_THREADS`, `STT_CONCURRENCY`, `STT_MAX_QUEUE`, `STT_KEEPWARM_MINUTES` | o (`small`, 2, 1, 2, 10) | Transcripción propia (detalle en §4b); `stt-modelo` descarga el modelo al volumen `stt_modelos` |
| `RESPALDO_EXT_*` | o | Respaldo externo (`PROVEEDOR`, `ENDPOINT`, `REGION`, `BUCKET`, `PREFIJO`, `RETENCION_DIAS`, `HORA`, `ANCHO_BANDA`); los secretos van por archivo (`docs/seguridad/RESPALDO-EXTERNO.md`) |

## 2. Inyectadas por los compose (`environment:`)

No van en ningún `.env`: el compose las fija por servicio.

| Servicio | Variables |
|---|---|
| `migrate`, `media` | Las URLs de base (`DATABASE_*`) y, en `media`, `STORAGE_*`, `MEDIA_TMP_DIR`; la imagen fija `MODERATION_MODEL_PATH` |
| `api` | `DATABASE_URL`, `DATABASE_ADMIN_URL`, `AI_SERVICE_URL`, `WEB_INTERNAL_URL`, `REDIS_URL`, `STORAGE_LOCAL_PATH`, `GEO_*_PROVIDER` y `GEO_PHOTON_URL` (Photon propio), `EVOLUTION_API_URL`, `EVOLUTION_WEBHOOK_BASE_URL`, `EVOLUTION_API_KEY`, `SEARXNG_URL`; `DATABASE_OWNER_URL`/`DATABASE_SUPERUSER_URL` van vacías a propósito; dev: `SMTP_*` de Mailpit |
| `ai` | `API_INTERNAL_URL`, `STT_URL` |
| `stt` / `stt-modelo` | `AI_INTERNAL_TOKEN_FILE`, `STT_*` de §1, `HF_HUB_OFFLINE=1` (`stt` sin Internet) |
| `evolution` / `evolution-db` | `AUTHENTICATION_API_KEY`, `DATABASE_CONNECTION_URI` y la configuración fija de Evolution (`INTEGRACIONES.md` §8.2); `POSTGRES_*` de su base |
| `web` (Caddy), `respaldos`, `searxng` | `API_UPSTREAM`, `CSP_*`, `CADDY_TRUSTED_PROXIES`; `PG*`; `SEARXNG_SECRET` (secreto `searxng_secret`), `SEARXNG_BASE_URL` |
| `mapa` / `photon` | `MAPA_HILOS`, `MAPA_HEAP_*` (en servidores pequeños, 1 hilo y 1536m) |
| dev `web` (Vite) | `VITE_API_PROXY_TARGET`, `CHOKIDAR_USEPOLLING` |

## 3. API (`apps/api/.env`, esquema `src/config/env.ts`)

| Variable | O/o | Para qué |
|---|---|---|
| `DATABASE_URL` | O | Rol `app_user` (RLS) |
| `DATABASE_ADMIN_URL` | O | Rol `app_admin` (sistema: jobs, CLIs, seed) |
| `BETTER_AUTH_SECRET` | O | Sesiones; deriva otros HMAC |
| `APP_ENCRYPTION_KEY` | O | Cifrado de credenciales por tenant |
| `PUBLIC_APP_URL` | O | CORS, enlaces de correo, catálogo |
| `API_PUBLIC_URL` | O | Webhooks, base de Better Auth (`<API_PUBLIC_URL>/auth`) |
| `AI_SERVICE_URL`, `AI_INTERNAL_TOKEN` | O | Servicio de IA y token API ↔ IA |
| `DATABASE_MEDIA_URL` | O (media) | Rol `app_media` |
| `DATABASE_OWNER_URL` | O (migrar/tests) | Rol dueño: migraciones |
| `DATABASE_SUPERUSER_URL` | o | Crea roles/extensiones y bases de prueba |
| `NODE_ENV` (development), `PORT` (4100), `LOG_LEVEL` (info), `TRUST_PROXY` (true) | o | Modo, puerto, log e IP real detrás de Caddy |
| `RATE_LIMIT_ENABLED` | o (true) | Limitador (pruebas/E2E: false) |
| `REDIS_URL` | o | Redis: limitador, bloqueos de login y 2FA, anti-replay del TOTP. Vacía = todo en PostgreSQL; caído = respaldo en PostgreSQL y `/health` `redis: degradado` |
| `BETTER_AUTH_TRUSTED_ORIGINS` | o | Orígenes extra |
| `WEB_INTERNAL_URL` | o | `index.html` para el SEO de `/p/*` |
| `BETTER_AUTH_SECRET_PREVIOUS`, `…_UNTIL`, `APP_ENCRYPTION_KEY_PREVIOUS` | o | Rotación (`ROTACION.md`) |
| `MEDIA_URL_SECRET` | o | HMAC de URL firmadas |
| `STRICT_SECRETS`, `RETIRED_SECRET_HASHES` | o | Rechazo de secretos débiles o retirados (`ROTACION.md` §8) |
| `AUTH_REQUIRE_EMAIL_VERIFICATION` (true), `AUTH_PUBLIC_REGISTRATION` (false), `AUTH_REQUIRE_MFA_FOR_ADMINS` (false) | o | Confirmar correo (pruebas/E2E: false), registro público (solo pruebas) y mínimo de 2FA de la plataforma |
| `JOBS_ENABLED`, `GEO_ENABLED` | o (true) | Workers, cron y outbox; `/v1/geo/*` (E2E: false) |
| `GEO_SEARCH_PROVIDER` (`photon`), `GEO_REVERSE_PROVIDER` (`nominatim`), `GEO_NEARBY_PROVIDER` (`overpass`), `GEO_PHOTON_URL` | o | Proveedores de mapas (el compose fija Photon propio) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | o | Correo |
| `PLATFORM_CONTACT_EMAIL` | o | Aviso de solicitudes «Publica con nosotros» |
| `GOOGLE_API_KEY`, `API_SERVICE_KEY` | o | Gemini global (extracción, monitor) y clave M2M IA → API |
| `META_APP_ID`, `META_APP_SECRET`, `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` | o | WhatsApp Cloud, Instagram, Messenger |
| `META_WA_CONFIG_ID` | o | Embedded Signup de WhatsApp (solo si tu empresa es Tech Provider de Meta) |
| `WHATSAPP_WEBHOOK_BASE_URL`, `EVOLUTION_WEBHOOK_BASE_URL` | o | Base de los webhooks (dev con Evolution) y la que llama Evolution por la red interna (vacía = la anterior) |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SITE_KEY`, `CAPTCHA_SECRET_KEY` | **O en producción** | Turnstile / hCaptcha de «Publica con nosotros» y del registro; sin ellas en producción el formulario se rechaza (`SECRETOS.md` §7) |
| `CAPTCHA_REQUIRED` | o (true en producción) | Exigir el reto; `false` solo en pilas de ensayo |
| `SECURITY_CONTACT` | o | Contacto de `/.well-known/security.txt`; vacío = no se publica |
| `INDEXNOW_KEY`, `INDEXNOW_ENABLED` (false) | o | IndexNow: clave de 32 hex (no secreta, se publica en `/<clave>.txt`) y aviso cada 5 min de cambios (exige `PUBLIC_APP_URL` https) |
| `STORAGE_DRIVER` (local), `STORAGE_LOCAL_PATH`, `STORAGE_PUBLIC_URL` (/media) | o | Archivos |
| `MEDIA_TMP_DIR`, `MODERATION_MODEL_PATH`, `MEDIA_FONTS_DIR` | o | Servicio media: temporales, clasificador ONNX y fuentes |
| `AUDIO_RETENTION_DAYS` | o (90) | Días que se conserva el audio (luego queda la transcripción; 0 = nunca) |
| `SEARXNG_URL` | o | Buscador del copiloto; vacía = «Búsqueda en internet» sin servicio |
| `LEGAL_COMPANY_NAME`, `LEGAL_COMPANY_ID`, `LEGAL_COMPANY_ADDRESS`, `LEGAL_COMPANY_CITY`, `LEGAL_COMPANY_JURISDICTION`, `LEGAL_DATA_EMAIL`, `LEGAL_COMPANY_PHONE` | o | Datos del operador (responsable del tratamiento) en las páginas legales; sin ellos muestran «[Por completar]» |
| `LEGAL_REVIEWED` | o (false) | `true` cuando un abogado revisó los textos: oculta la nota de plantilla |
| Opcionales (§6) | o | Evolution, Twilio, OpenAI, Stripe, plan, S3, Wasi, Notion |

### Constantes de la API (`src/config/constants.ts`)

No son variables: servidor y limitador (`BODY_LIMIT_BYTES`, `RATE_LIMIT_*`), auth (`AUTH_*`), asistente
(`BOT_*`, `AI_AGENT_TIMEOUT_MS`), Meta (`META_*_VERSION`), pools y jobs (`DB_POOL_*`, `JOB_*`), webhooks salientes
(`WEBHOOK_*`), mapas (`GEO_*` de URL, tiempos y topes) y servicio media (`MEDIA_CONSTANTS`). Los valores están
en el archivo.

## 4. Servicio de IA (`apps/ai/.env`, `app/config.py`)

| Variable | O/o | Para qué |
|---|---|---|
| `AI_INTERNAL_TOKEN` | O | Token API ↔ IA (≥ 16) |
| `STRICT_SECRETS` | o (false) | Rechaza secretos débiles |
| `API_INTERNAL_URL`, `API_SERVICE_KEY` | o | Pasarela de la API y su clave M2M |
| `GOOGLE_API_KEY` | o | Gemini (sin ella: 503 AI_NOT_CONFIGURED) |
| `MODEL_AGENT`, `MODEL_UTILITY` | o (gemini-3.1-flash-lite) | Modelos de Gemini |
| `LOG_LEVEL`, `ENV` | o (info, producción) | Log; el puente solo corre con development/test |
| `AI_FAKE_MODE` | o (false) | Respuestas deterministas sin Gemini (desarrollo) |
| `AI_PROVIDER`, `AI_BRIDGE_DIR` | o (`gemini`) | `gemini` · `deepseek` · `openai` · `anthropic` · `bridge` (solo desarrollo) |
| `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | o | Claves para el agente y la memoria con ese `AI_PROVIDER` o en `AI_FALLBACK` |
| `AI_FALLBACK` | o (vacío) | Respaldo por entorno: `proveedor[:modelo]` separados por comas, en orden. La cadena `llm` de la petición gana (`IA-PROVEEDORES.md`) |
| `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL_OPENAI` | o | Embeddings alternativos (§6) |
| `STT_URL` | o (compose: `http://stt:4400`) | Transcripción propia, primer eslabón de las notas de voz. Vacía = sin ella |
| `STT_TIMEOUT_SECONDS` | o (160) | Espera máxima de una transcripción propia; luego sigue la cadena |

Constantes (`app/constants.py`): rondas de herramientas, límites del prompt, RAG e historial, tiempos y
reintentos de la pasarela, y `EMBEDDING_DIMENSIONS` (1536; igual en todos los entornos que comparten datos).

## 4b. Transcripción propia (`apps/stt`, `stt/config.py`)

Sin `.env` en Docker (todo por `environment:`; `apps/stt/.env.example` es para correrlo a mano).

| Variable | O/o | Para qué |
|---|---|---|
| `AI_INTERNAL_TOKEN` (`_FILE`) | O | El mismo token interno de la IA (cabecera `X-Internal-Token`) |
| `STT_MODEL` | o (`small`) | Modelo de faster-whisper o carpeta CTranslate2 |
| `STT_COMPUTE_TYPE`, `STT_BEAM_SIZE` | o (`int8`, 1) | Cuantización en CPU y haz de búsqueda (1 = el más rápido) |
| `STT_THREADS`, `STT_CONCURRENCY` | o (2; 2 en el servicio y 1 en el compose) | Hilos en total (por transcripción: `STT_THREADS ÷ STT_CONCURRENCY`, mín. 1) y transcripciones simultáneas |
| `STT_MAX_QUEUE`, `STT_KEEPWARM_MINUTES` | o (2, 10) | Audios esperando (más → 503 `QUEUE_FULL` y la IA usa la cadena) y mantenimiento tras inactividad (0 = apagado) |
| `STT_MAX_MB`, `STT_MAX_SECONDS`, `STT_DEADLINE_SECONDS` | o (25, 900, 150) | Topes del archivo (413) y corte de una transcripción (504; menor que `STT_TIMEOUT_SECONDS` de la IA) |
| `STT_MODELS_DIR`, `STT_OFFLINE`, `LOG_LEVEL` | o (`/models`, true, info) | Volumen de modelos sin descargas al cargar; el log nunca registra audio ni texto |

## 5. Web (`apps/web/.env`, Vite)

| Variable | O/o | Para qué |
|---|---|---|
| `VITE_API_PROXY_TARGET` | o (dev) | Proxy de `/api` en `vite` |
| `VITE_MAP_TILES_URL`, `VITE_MAP_GLYPHS_URL` | o (vacías = propias `/tiles/*`) | Respaldo público (OpenFreeMap) sin el perfil `mapa`, o vuelta atrás en producción (`--build-arg` de `Dockerfile.web`) |
| `VITE_TILES_PROXY_TARGET`, `CHOKIDAR_USEPOLLING` | o (dev) | Proxy de `/tiles` en `vite` y recarga en Docker |
| `VITE_USE_MOCKS` | o (dev) | Mocks MSW |
| `VITE_PUBLIC_SITE_URL` | o (build) | Canonical y og:image absolutos cuando haya dominio |

## 6. Integraciones opcionales

| Variables | Uso en el código |
|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ESENCIAL_MONTHLY` | `modules/billing/*` (cobro, webhook `/webhooks/stripe`) y estado de integraciones |
| `PLAN_LIMITS_ENABLED` | `billing/guard.ts`, `messaging/store.ts` (false = sin límites de plan) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_URL`, `S3_FORCE_PATH_STYLE` y `STORAGE_DRIVER=s3` / `MEDIA_STORAGE_DRIVER` | `integrations/storage`, servicio media |
| `OPENAI_API_KEY` (API e IA), `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL_OPENAI` | API: estado y prueba de integraciones; IA: embeddings alternativos |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`; `EVOLUTION_API_URL`, `EVOLUTION_API_KEY` (+ perfil `evolution`) | Proveedores Twilio y Evolution (QR) de WhatsApp |
| `WASI_API_URL`, `WASI_ID_COMPANY`, `WASI_TOKEN`, `NOTION_TOKEN`, `NOTION_DATABASE_ID`, `NOTION_OWNERS_DATABASE_ID` | Solo alimentan el estado «configurada por el servidor» y la prueba de conexión: la sincronización usa SOLO la configuración de cada inmobiliaria (una cuenta global no sirve en multi-tenant) |

## 7. Scripts, pruebas y CI (no son configuración de la app)

- Pruebas: `TEST_DATABASE_NAME` (base propia por agente), `REDIS_TEST_URL` (sin ella se saltan las pruebas de
  Redis), `WRITE_PERMISOS_DOC`, `CADDY_TEST_*`, `CADDY_IP_TEST_*`, `CURL_TEST_IMAGE`, `DOCKER_TEST_CLEANUP`
  (pruebas Docker del Caddyfile).
- E2E (`apps/e2e`): `E2E_*` y lo que `stack.ts` fija a la API y la web (bases, secretos aleatorios,
  `RATE_LIMIT_ENABLED=false`, `AUTH_REQUIRE_EMAIL_VERIFICATION=false`, `GEO_ENABLED=false`).
- CI (`.github/workflows/ci.yml`): `POSTGRES_*` del servicio y las cuatro `DATABASE_*`.
- `scripts/`: `RAIZ`, `COMPOSE_ARGS`, `VENTANA_AUTH_DIAS`, `FORZAR_CIERRE`, `VIGILAR_URL`, `VIGILAR_AVISO_URL`,
  `CARGA_*`, `API_URL`, `APP_ORIGIN`, `SEED_DEMO`.
