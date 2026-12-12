# API — convenciones y cómo agregar un módulo

> **En corto:** convenciones de la API (Hono + Drizzle + Better Auth), cómo agregar un módulo y la lista de endpoints. El módulo de referencia es `modules/properties`.
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md) · [seguridad](../diagramas/seguridad.md)

Node 24 + Hono 4 + Drizzle + PostgreSQL 18 (RLS) + Better Auth. Código en `apps/api/src`. Contratos (Zod +
tipos) en `packages/contracts` (fuente única para api y web). Copia la forma de **`modules/properties`**.

## 1. Estructura

```
apps/api/src/
  index.ts · bootstrap.ts (createDeps) · app.ts · context.ts   arranque, dependencias, rutas, tipos
  config/env.ts         esquema Zod del entorno (fail-fast); constants.ts
  auth/ · middleware/ · lib/ (errors, audit, crypto, scope, password) · realtime/ (LISTEN/NOTIFY + SSE)
  integrations/         email, storage (local/s3), whatsapp, meta-messaging, ai, wasi, notion
  routes/               media (/media/* con Range), reserved (/public, /webhooks, /internal/bot)
  media-worker/         servicio `media` (ffmpeg + libvips): ver MULTIMEDIA.md
  modules/<dominio>/    routes.ts · service.ts · repo.ts · mappers.ts (los grandes, en subcarpetas)
  jobs/ (pg-boss: outbox, automatizaciones, mantenimiento) · cli/ (contratos §14, rotación) · db/
apps/api/tests/         pruebas (misma estructura que src/); ayudantes en tests/support/
```

## 2. Grupos de rutas

| Prefijo | Auth | Notas |
|---|---|---|
| `GET /health` | — | Sin rate limit. 503 si la BD no responde |
| `GET|HEAD /media/*` | — | Archivos del driver local: `Range`, `ETag`/304; ver [MULTIMEDIA](MULTIMEDIA.md) §6 |
| `/auth/*` | — / sesión | Better Auth + `GET /auth/me` (`POST /auth/register-tenant` solo con `AUTH_PUBLIC_REGISTRATION=true`, pruebas) |
| `GET /v1/openapi.json` | — | OpenAPI 3.1 de la API pública (generado de los Zod) |
| `/v1/*` | **sesión o API key** | autenticación → autorización central → rate limit por tenant → límite por API key → módulos |
| `/public/*`, `/seo/*` | — | Portal, catálogo público (`app_public`) y documentos SEO |
| `/webhooks/*` | firma del proveedor | WhatsApp (Evolution/Meta/Twilio) |
| `/internal/bot/*` | Bearer M2M + `X-Tenant-Id` | Pasarela del Empleado IA ([ASISTENTE-CONFIGURABLE](ASISTENTE-CONFIGURABLE.md) §18) |
| `/platform/*` | sesión de `platform_admins` + 2FA | Consola de plataforma (§13). Otro actor → 404 genérico |

La API sirve en la raíz; la web la llama como `/api/...` (Vite y Caddy quitan `/api`). Middlewares
globales (orden): `requestId` → `clientIp` (`TRUST_PROXY`) → `requestLog` (nunca cuerpos, query, cookies
ni cabeceras) → `secureHeaders` → `cors` (`PUBLIC_APP_URL` + extra) → rate limit por IP → límite de cuerpo
JSON (`BODY_LIMIT_BYTES`; multipart lo fija cada ruta).

## 3. Respuestas y errores

- Éxito: `{ success: true, data }` (`ok(data)`). Listas: `paginated(items, total, q)` →
  `{ items, total, page, pageSize, totalPages }`. Borrado: `{ id, deleted: true }`.
- Error: `{ success: false, error: { code, message, details? } }`. Códigos en
  `packages/contracts/src/common.ts` (`ERROR_CODES`). Lanzar `AppError` o `errors.*`:

```ts
throw errors.notFound('Propiedad')            // 404 NOT_FOUND (cuerpo SIEMPRE genérico)
throw new AppError(409, 'INVALID_STATE', 'La cita ya está cancelada')
```

`middleware/error-handler.ts` traduce además `ZodError` → 400 `VALIDATION_ERROR`, JSON inválido → 400,
PG `23505` → 409 `CONFLICT` (mensaje en `UNIQUE_MESSAGES`: agrega ahí las restricciones nuevas), `23514`
→ 400, `23503` → 400/409, `42501` (RLS) → 403, `57014` → 503 y otro → 500 (se registra con request-id).

**Sin fuga de información**: todo 404 responde `{code:'NOT_FOUND', message:'Recurso no encontrado'}`, todo
403 (salvo `ACCOUNT_DISABLED`) `{code:'FORBIDDEN'}` y todo 401 fuera de `/auth/*` `{code:'UNAUTHORIZED'}`
(`GENERIC_*` en `middleware/error-handler.ts`). `/health` no expone versión.

## 4. Autenticación, tenancy y permisos

- **Better Auth** (`auth/better-auth.ts`) con las tablas `auth.*` y el pool `app_admin`. Cookie
  `inmo.session_token` (`__Host-` en producción). `GET /auth/get-session` devuelve `AuthSession` o `null`.
- **Seguridad de autenticación**: detalle en [CONTROLES](../seguridad/CONTROLES.md); `auth/flows.ts`
  envuelve Better Auth (solo `ALLOWED_AUTH_ENDPOINTS`; el resto 404). Las escrituras en `/auth/*` exigen
  un `Origin` permitido.
- `requireAuth(deps)` deja en el contexto:
  - `c.var.auth`: `{ userId, sessionId, email, fullName, role, tenant: { id, name, slug, logoUrl, plan } }`
  - `c.var.db.run(fn)` / `c.var.db.read(fn)`: cada llamada abre **una** transacción
    `withTenant(app_user, { tenantId, userId, role })` → RLS siempre activa (`read` es READ ONLY). No
    mantener la transacción abierta durante E/S externa (correo, storage, IA).
- Las rutas pasan `scopeOf(c)` (`{ auth, db, log, clientIp }`) al servicio: el servicio no depende de Hono.
- **Autorización central** (`middleware/authorize.ts`): cada ruta de `/v1` declara su permiso en
  `packages/contracts/src/route-policies.ts` (`API_ROUTE_POLICIES`, clave `MÉTODO /v1/patrón`);
  `authorizeRoute()` aplica `decideAccess(rol, permiso)` de `permissions.ts`: 404 si el rol no ve el
  recurso, 403 si no puede la acción. Con API key, la ruta debe estar además en `PUBLIC_API_OPERATIONS`
  (si no, 404). `createApp` **no arranca** si una ruta no declara su permiso (`assertRoutePolicies`).
- `redactResponse()` aplica `FIELD_POLICY` (contactos enmascarados para read_only…) y recorta las
  respuestas de API keys al esquema público; `deniedAccessAudit` registra 403/404 (`access.denied`). Los
  **límites del plan** están apagados por defecto (`PLAN_LIMITS_ENABLED=false`; `modules/billing/guard.ts`
  es no-op); el rate limit y los tamaños por archivo aplican siempre. Matriz: [PERMISOS](../seguridad/PERMISOS.md).
- **Aislamiento**: nunca recibir `tenant_id` del cliente (sale de `scope.auth`). Un recurso de otro tenant
  es invisible por RLS → **404**. Las FK no respetan RLS: validar en el servicio que las referencias
  (ownerId, assignedTo…) sean del tenant (`assertReferences` en properties).
- `withSystem` (pool `app_admin`, BYPASSRLS) solo para Better Auth, registro, invitaciones, webhooks antes
  de conocer el tenant y jobs. Siempre filtrar `tenant_id`.

## 5. Auditoría y tiempo real

- Toda mutación escribe `audit(tx, scope, { action: '<entidad>.<verbo>', entity, entityId, diff })`
  **dentro** de su transacción (`lib/audit.ts`; `shallowDiff` arma el diff). Nunca secretos.
- Eventos SSE: `publishEvent(tx, tenantId, type, data)` dentro de la transacción (NOTIFY se entrega al
  confirmar). Tipos en `packages/contracts/src/realtime.ts`; payloads mínimos (ids). `GET /v1/events`.

## 6. Cómo agregar un módulo (receta)

1. **Contrato** en `packages/contracts/src/<dominio>.ts` (create/update/listQuery y salida); exportar desde el barrel.
2. `modules/<dominio>/repo.ts`: funciones `(tx: Tx, …)` solo con Drizzle, sin reglas ni HTTP (`escapeLike`;
   paginación con `count()` del mismo `where`; orden con desempate por `id`). `mappers.ts`: fila → contrato.
3. `service.ts`: reglas con `scope.db.run/read`, validación de referencias, auditoría y `publishEvent`;
   E/S externa fuera de la transacción.
4. `routes.ts`: `new Hono<AppEnv>()`, `validate('json'|'query'|'param', schema)`, `c.json(ok(...), status)`.
   Rutas literales (`/media`, `/board`) antes de `/:id`. El permiso NO va en la ruta: declara cada
   `MÉTODO /v1/patrón` en `route-policies.ts` y su entrada/salida en `packages/contracts/src/route-io/`
   (`ROUTE_IO`; toda ruta GET sin entrada hace fallar la conformidad).
5. Montar en `app.ts`: `v1.route('/<dominio>', <dominio>Routes(deps))`.
6. Pruebas en `apps/api/tests/modules/<dominio>/<dominio>.int.test.ts` (§9) y regenerar
   `docs/seguridad/PERMISOS.md`.

## 7. Integraciones disponibles

- **Correo** (`integrations/email`): `deps.email.send({ to, subject, html, text })` nunca lanza; sin
  `SMTP_HOST` → `{ sent: false }`. Plantillas en `templates.ts`. Dev: Mailpit.
- **Storage** (`integrations/storage`): claves armadas por el servidor (`<tenantId>/<carpeta>/<uuid>.<ext>`);
  validar MIME declarado + firma real (`matchesSignature`) + tamaño. Drivers `local` (`STORAGE_LOCAL_PATH`)
  y `s3`; sin configuración → 503 `INTEGRATION_NOT_CONFIGURED`. Borrar archivos **después** de confirmar
  la transacción. Multimedia: [MULTIMEDIA](MULTIMEDIA.md).
- **Cifrado** (`deps.cipher`, `lib/crypto.ts`): `encryptJson(value, aad)` / `decryptJson(text, aad)` con
  AES-256-GCM, formato `v1.<kid>.<iv>.<ct>.<tag>`, rotación con `APP_ENCRYPTION_KEY_PREVIOUS`; usar
  `aad = '<tenantId>:<tipo>:<id>'`.

## 8. Rate limiting

Token bucket (`middleware/rate-limit.ts`): cubetas `ip` (`RATE_LIMIT_MAX`), `auth` (`RATE_LIMIT_AUTH_MAX`),
`tenant` (`RATE_LIMIT_TENANT_MAX`), `apikey:<id>`, `bot:<tenant>` y las de cada módulo; 429 `RATE_LIMITED`
con `Retry-After` y `RateLimit-*`. Para un módulo:
`deps.rateLimiter.middleware('nombre', capacidad, (c) => clave)`.

**Almacén (`RATE_LIMIT_STORE`)**: `postgres` con `NODE_ENV=production`, `memory` en desarrollo y pruebas.

- `memory` (`MemoryRateLimitStore`): por proceso (con N réplicas el límite efectivo es N veces).
- `postgres` (`middleware/rate-limit-postgres.ts`): compartido, tabla `rate_limit_buckets` (UNLOGGED, RLS
  forzada), una sentencia atómica por petición; si la base no responde, **permite** y registra el error.
- `redis` (`middleware/rate-limit-redis.ts`, con `REDIS_URL`): script Lua atómico y el almacén anterior de respaldo.

Con `REDIS_URL` todas las cubetas y los bloqueos de login y 2FA (`auth/lockout-store.ts`, respaldo en
`auth.login_throttle`) van a Redis; si cae, cada operación usa PostgreSQL y `/health` muestra
`"redis": "degradado"`. Más: [ESCALA](ESCALA.md) §5 y [CONTROLES](../seguridad/CONTROLES.md) §6.1.

## 9. Pruebas

Todas en `apps/api/tests/` (misma estructura que `src/`; ayudantes en `tests/support/`).

- **Unitarias** (`*.test.ts`): sin BD.
- **Integración** (`*.int.test.ts`): proyecto `db` de Vitest; `globalSetup` crea `inmobiliaria_test` (o
  `TEST_DATABASE_NAME`) con migraciones + seed. `buildIntApp()` da `{ app, deps, outbox, storageRoot, su,
  admin, close }`; `Client` mantiene la cookie; `registerTenant(app)` crea un tenant; `cleanupTestData(admin)`.
- Casos mínimos por módulo: CRUD feliz, validación 400, permisos por rol, aislamiento (tenant B → 404),
  auditoría y eventos. En `apps/api`: `TEST_DATABASE_NAME=inmobiliaria_<x>_test npx vitest run <archivo> --maxWorkers=2`.

## 10. Endpoints

La lista autoritativa es el código:

- **Permiso por ruta de `/v1`**: `API_ROUTE_POLICIES` en `packages/contracts/src/route-policies.ts` (las de
  `/platform`, `PLATFORM_ROUTE_POLICIES`). Matriz por rol: [PERMISOS](../seguridad/PERMISOS.md).
- **Entrada y salida**: `packages/contracts/src/route-io/` (`ROUTE_IO`). **Rutas**:
  `apps/api/src/modules/<dominio>/routes.ts`. **API pública con API keys**: §11.

Reglas transversales que no salen de los esquemas:

- Crear una cita o escalación ya existente (misma clave de deduplicación) → 200 con `deduplicated: true`.
- No existen endpoints públicos de «Me interesa» / «Solicitar visita» (404 genérico). La ficha pública
  (`/public/catalog/:slug/properties/:id`) incluye `address` SOLO si la ubicación es exacta.
- `POST /public/portal/partner-requests` (solicitud de inmobiliaria SIN cuenta → `partner_requests`; aviso a
  `PLATFORM_CONTACT_EMAIL`): 202 idéntico, 3 por IP y hora, campo trampa y reto anti-bots si hay `CAPTCHA_*`;
  `consentVersion` (de `CONSENT_TEXTS` o 400) guarda la evidencia en `consent_records` en la MISMA
  transacción (`modules/consents/record.ts`).
- `POST /v1/leads` exige `dataAuthorization: true`; el asistente envía el aviso de privacidad antes de su
  primera respuesta (`messaging/privacy-notice.ts`). Derechos del titular: exportar (`leads:export`), suprimir
  (`leads:delete`, `{ confirmation: "SUPRIMIR" }`) y `/v1/data-requests` (vencimiento en días hábiles).
- CSV de leads: `GET /v1/leads/export` (hasta 5.000 filas). Importación masiva: [IMPORTACION](IMPORTACION.md).

**SEO:** Caddy reescribe `GET|HEAD /p/*` a `/seo/p/*` en la API, que toma el `index.html` de la web
(`WEB_INTERNAL_URL`, caché 60 s) e inyecta título, description, canonical, hreflang `es-CO`, Open Graph,
Twitter y JSON-LD (catálogo: `RealEstateAgent` + `CollectionPage` + `ItemList`; ficha: `RealEstateListing`),
todo escapado. Inexistente → la SPA con 404 y `noindex`. `GET|HEAD /` va a `/seo/inicio`
(`modules/public/seo-home.ts`, `seo-landing.ts`): completa `portal.html` con el inventario publicado; las
búsquedas indexables (`/?operationType=…&propertyType=…&city=…`) llevan H1, canonical e `ItemList`; otras
combinaciones, `noindex, follow`. Si la API falla, Caddy sirve el HTML estático.

## 11. API pública con API keys

Registro único: `PUBLIC_API_OPERATIONS` (`packages/contracts/src/public-api-operations.ts`). La API lo usa
para **autorizar** (`middleware/authorize.ts`), exigir **cuerpos estrictos** (`middleware/public-api-body.ts`)
y **documentar** (`GET /v1/openapi.json`, `modules/public-api/openapi.ts`); la web, para la referencia
(Configuración → API keys → Documentación). Cada operación usa los MISMOS esquemas que `ROUTE_IO`; la prueba
`apps/api/tests/modules/public-api/openapi.test.ts` compara registro ⇄ `ROUTE_IO` ⇄ `API_ROUTE_POLICIES` ⇄ documento.

**URL base de producción:** `https://tu-dominio.com/api` (`PUBLIC_API_PRODUCTION_URL`; rutas bajo `/v1`).

- Credencial: `Authorization: Bearer imb_<64 hex>`; en BD solo SHA-256 + prefijo de 8. Debe estar activa, no
  vencida, y su creador activo, del mismo tenant y **todavía admin** (si no, 401 genérico;
  `lib/api-key-auth.ts`). El bot-gateway no acepta API keys.
- Rol efectivo: `write`/`*` → `agent`, `read` → `read_only` (nunca admin); RLS = tenant de la clave +
  usuario creador. Solo las operaciones del registro aceptan clave; el resto de `/v1` → **404**; scope
  insuficiente → 403.
- **Cuerpos estrictos:** un campo no declarado (también anidado) → 400 (`unrecognized_keys`).
- **Límites (`PUBLIC_API_RATE_LIMITS`, ventana 60 s, rige el menor):** el de la clave (`rate_limit_per_minute`,
  60 por defecto, 1–1000), 120 por IP (`RATE_LIMIT_MAX`) y 600 por inmobiliaria (`RATE_LIMIT_TENANT_MAX`); la
  prueba del OpenAPI exige que coincidan con `config/constants.ts`.
- Errores de negocio: 409 `CONFLICT` (teléfono repetido, horario fuera de franjas con
  `details.availableSlots`), 409 `WINDOW_CLOSED`/`PROACTIVE_LIMIT` (§12.3), `INVALID_STATE` en citas, 422
  `CONTENT_NOT_ALLOWED` en propiedades.
- Auditoría: `actor_type = 'api_key'`, actor = creador, `diff.viaApiKey = { id, name }`. Gestión (admin):
  `GET/POST /v1/api-keys`, `PATCH /:id`, `POST /:id/rotate`, `/:id/revoke`, `DELETE /:id` (la clave se ve UNA vez).

Operaciones públicas: `GET /v1/whoami`, propiedades, propietarios, leads, conversaciones (enviar sale por
el canal con la ventana de 24 h, asíncrono), citas y escalaciones.

### 11.1 Webhooks salientes

Avisan a los sistemas del cliente de lo que ocurre en SU inmobiliaria. Contrato:
`packages/contracts/src/webhooks.ts`; código: `apps/api/src/modules/webhooks-out/`; UI: Configuración →
API keys → Webhooks; OpenAPI: sección `webhooks`.

**Gestión** (solo admin, `api_keys:manage`; el resto → 404): `GET|POST /v1/webhook-endpoints` (201 con
`secret` UNA vez; máx. 10 por tenant), `GET|PATCH|DELETE /:id` (`enabled=true` reactiva), `POST
/:id/rotate-secret` (el anterior sigue firmando 24 h), `POST /:id/test` (`webhook.test` firmado, sin
reintentos), `GET /:id/deliveries?status=` (`pending|retrying|succeeded|dead`) y `POST
/:id/deliveries/:deliveryId/retry`. Se audita sin el secreto; se guarda cifrado (AAD
`<tenant>:webhook_endpoint:<id>`).

**Eventos** (dominio del outbox; los internos no se exponen): `lead.{created,status_changed,bot_paused,bot_unpaused}`,
`appointment.{created,confirmed,cancelled,completed,no_show,rescheduled,escalated}`,
`escalation.{created,assigned,resolved}`, `property.deactivated`. `data` lleva solo identificadores.

**Petición:** `POST` JSON `{ id, type, createdAt, tenantId, data }` con `X-Inmo-Event`, `X-Inmo-Event-Id`
(igual en los reintentos: deduplicar con él), `X-Inmo-Delivery` y `X-Inmo-Signature`
(`USER_AGENT` en `webhooks-out/dispatcher.ts`).

**Firma:** `X-Inmo-Signature: t=<unix s>,v1=<hex>` con `hex = HMAC-SHA256(secreto completo whsec_…,
"<t>.<cuerpo crudo>")`. Tras rotar llegan dos `v1=` durante 24 h. El receptor usa el cuerpo CRUDO, compara en
tiempo constante contra cualquier `v1` y **rechaza `t` con más de 300 s de diferencia**
(`WEBHOOK_SIGNATURE_TOLERANCE_SECONDS`). Responder 2xx en < 10 s.

**Entrega y dead-letter:** fan-out desde el outbox (una fila en `webhook_deliveries` por evento y endpoint
activo suscrito del MISMO tenant; idempotente) y envío por un bucle propio (`WEBHOOK_POLL_MS`). Fallo (no
2xx, red, tiempo > `WEBHOOK_TIMEOUT_MS`, redirección o destino bloqueado) → reintentos crecientes (1, 3, 9,
27, 81 min, 4 h, 12 h…) hasta `WEBHOOK_MAX_ATTEMPTS` → `dead`. Tras `WEBHOOK_DISABLE_AFTER_FAILURES` fallos
seguidos y `WEBHOOK_DISABLE_MIN_HOURS` el endpoint se desactiva y los admins reciben un correo. Retención:
`WEBHOOK_PAYLOAD_RETENTION_DAYS` y `WEBHOOK_DELIVERY_RETENTION_DAYS` (valores en `config/constants.ts`).

**SSRF (al guardar y en CADA envío):** solo `https://` (`http://` y loopback solo con
`WEBHOOKS_ALLOW_LOCAL_TARGETS`, ignorado con `NODE_ENV=production`), sin usuario/clave ni nombres internos.
TODAS las direcciones del host deben ser públicas (se bloquean privadas, loopback, link-local, metadatos
de nube, CGNAT, multicast, IPv4 mapeadas, NAT64…); en el envío se vuelve a resolver y se conecta a la IP
validada (sin DNS rebinding); sin redirecciones; máximo 64 KB de respuesta.

## 12. Otros endpoints

Los demás están en su `routes.ts` (§10). Los que necesitan explicación:

- `POST /v1/properties/extract` (`properties:write`, IA `/extract-property`, 10/min por usuario, 503 sin IA).
- Leads: notas, sugerencia de cierre (`/close-suggestion/{confirm,dismiss}`), `/verify`; reportes por asesor
  en `/v1/dashboard/reports`. Consentimientos: `GET /v1/leads/:id/consents`, `GET /v1/consents` (admin).
- Monitor: `POST /v1/monitor/chat` y `/chat/reset` (admin; agente real sin WhatsApp ni CRM; 20/min).

### 12.1 Asistente configurable

Módulo `apps/api/src/modules/assistant/` (`routes.ts`, `service.ts` borrador, `versions.ts`, `state.ts`,
`repo.ts`, `runtime.ts`). Diseño: [ASISTENTE-CONFIGURABLE](ASISTENTE-CONFIGURABLE.md). Todas las rutas piden
`assistant:configure` (solo admin; el resto, 404). Contratos en `packages/contracts/src/assistant/`.

- `GET /v1/assistant` (borrador con `draftRevision`, publicada, `changedNodes`, `notices`);
  `PUT /v1/assistant/draft`, `PATCH /draft/nodes/:node` (UN nodo; campo desconocido → 400),
  `POST /draft/discard`.
- `POST /publish` `{ expectedRevision, note }`: versión N+1 inmutable (sin cambios → 409). `GET /versions`,
  `GET /versions/:id?against=` (diff), `POST /versions/:id/restore` `{ expectedRevision, mode, note }`.
- `POST /test-chat`, `/test-chat/reset`, `/knowledge/search-test` y `POST /v1/tenant/bot-prompt/generate`.

Toda escritura lleva `expectedRevision`: si otra persona guardó antes → 409 `CONFLICT`
(`details.reason = 'DRAFT_CONFLICT'`). La auditoría guarda las RUTAS cambiadas, nunca el contenido. El
pipeline lee con `getPublishedAssistantConfig(deps.data, tenantId)` (congelado; caché `ASSISTANT_CONFIG_CACHE_SIZE`).

### 12.2 Números de WhatsApp = bandejas

Diseño: [CANALES-Y-BANDEJA](CANALES-Y-BANDEJA.md) (§2–§5 y §11). Contratos en
`packages/contracts/src/whatsapp-numbers.ts`; módulo `apps/api/src/modules/whatsapp/numbers/` (`service.ts`,
`lifecycle.ts`, `bind.ts`, `meta.ts`, `templates.ts`, `webhook.ts`, `inbound.ts`). Cada número (E.164, único
entre los vigentes de la plataforma) es una bandeja con VÍAS (filas de `whatsapp_channels`, una por
proveedor) y una sola activa para enviar. Lectura `whatsapp:read` (admin, asesor y solo lectura; sin
`externalId`, `lastError`, `webhookUrl` ni `testContacts` para los dos últimos: `FIELD_POLICY.whatsapp`); el
resto `whatsapp:manage` (solo admin). API keys: 404.

Rutas (bajo `/v1/whatsapp`):

- `GET /overview`, `GET /numbers?archived=`, `GET /numbers/:id` (`state`
  `pending|connected|disconnected|archived`, `activeRouteId`, `routeChoiceNeeded`, `testMode`, `routes[]`).
- `POST /numbers` conecta por QR una bandeja nueva (201 con el QR; 402 `PLAN_LIMIT` si cuenta para el
  límite; 503 sin Evolution). `PATCH /numbers/:id` (`name`, `isDefault`, `testMode`, `testContacts` ≤ 10).
  `POST /numbers/:id/connect` reconecta por QR (otro número escaneado → `number_mismatch`).
  `GET /numbers/:id/routes/:routeId/status` (QR vigente).
- `POST /numbers/:id/active-route` `{ routeId, disconnectOther? }` (la vía debe estar conectada; si no, 409);
  `POST …/routes/:routeId/unlink` y `DELETE …/routes/:routeId` / `DELETE /numbers/:id` con `{ confirm: true }`.
- Meta: `POST /meta/discover` (el token no se guarda), `POST /meta/connect` (crea la bandeja o se UNE a la
  del mismo número), `POST /meta/embedded-signup` (503 sin `META_APP_ID` + `META_WA_CONFIG_ID`),
  `GET|POST /numbers/:id/routes/:routeId/templates[/sync]`.

**Desvincular ≠ borrar.** Desvincular cierra la sesión de la vía; reconectar el MISMO número sigue con todo.
Borrar una bandeja la elimina solo si nunca tuvo número ni vía conectada; si no, se **archiva** (sale del
límite; conectar otra vez ese número la desarchiva). **Nunca** se borran conversaciones, mensajes ni leads.

**Errores:** límite → 402 `PLAN_LIMIT` (`PATCH /platform/tenants/:id { whatsappNumbersLimit }`, 1–50, por
defecto 1). Número vigente en otra inmobiliaria → 409 `CONFLICT` (`details.reason = 'number_unavailable'`).

**Webhooks:** Evolution exige `x-webhook-secret` (por vía) **y** `apikey` = token de la instancia (las vías
sin token propio se aceptan un plazo de gracia). Meta: `/webhooks/whatsapp/meta/:routeId` y
`/webhooks/whatsapp/meta` (GET con `META_WEBHOOK_VERIFY_TOKEN`, POST firmado con `META_APP_SECRET`, enrutada
por `phone_number_id`). Una vía de Meta/Twilio desvinculada no entrega mensajes.

**Tiempo real:** `whatsapp.number` y `whatsapp.status` por vía.

### 12.3 Bandeja de conversaciones

Diseño: [CANALES-Y-BANDEJA](CANALES-Y-BANDEJA.md) §6–§7 y §13. Contratos en `packages/contracts/src/inbox.ts`;
módulo `apps/api/src/modules/inbox/` (`repo.ts`, `service.ts`, `reply.ts` ventana + reapertura). Ventana:
`modules/messaging/conversation-window.ts`; anti-spam: `messaging/proactive-guard.ts`. Mensajes ricos y
acciones por mensaje con capacidades POR VÍA (`UNSUPPORTED_BY_PROVIDER` 422, `OUTSIDE_EDIT_WINDOW` 409,
`NOT_DELIVERED` 409, `PROVIDER_ERROR` 502): CANALES-Y-BANDEJA §14 y `modules/inbox-messages/`. API keys: 404.

- `GET /v1/inbox` (`conversations:read`): cursor (`last_message_at` + `id`), `limit` ≤ 100; filtros `channel`,
  `numberId`, `bot`, `unread`, `escalated`, `mine`, `status=closed`, `spam`, `q`; teléfono/@usuario
  redactados por rol. `GET /v1/inbox/counts` y `/:id`.
- `POST /v1/conversations/:id/read`: leído PERSONAL (`conversation_reads`, RLS por usuario).
- `conversations:write`: `POST /take` (`{ force? }`: `taken_by = yo` y asistente en pausa sin reanudación
  automática; tomada por otro → 409 salvo admin con `force`), `/release`, `/not-spam` (quita la marca y
  reanuda; `conversation.spam_cleared`), `/template` (reapertura fuera de 24 h con `retomar_conversacion`; por
  QR sale su texto equivalente; una vez hasta que el cliente responda) y `/messages`.
- `POST /v1/conversations/:id/messages` valida la ventana: dentro de 24 h texto libre; fuera, por QR acepta
  UN mensaje y por Meta/Twilio 409 `WINDOW_CLOSED` (`action: 'reopen_template'`); ya reabierta o sin
  mensajes del cliente → `action: 'wait'`. Sale por la vía ACTIVA del número.

**Ventana (`window` de cada fila):** `state` `open|closing|closed` (closing = últimas 2 h; en
Instagram/Messenger, de 24 h a 7 días: solo una persona), `closesAt`, `action`
`reply|reopen_text|reopen_template|wait`, `reopenSentAt`. **Anti-spam (409 `PROACTIVE_LIMIT`):** contacto
excluido u `opt_out`, número QR en calentamiento (`warmup_until`), calidad ROJA en Meta, o ya 2 proactivos
al contacto en 24 h. Tiempo real: `message.created` y `conversation.updated`.

Chat nuevo y herramientas tipo WhatsApp Web (`/v1/inbox/new-chat`, perfil, búsqueda, bloqueo, etiquetas,
respuestas rápidas): CANALES-Y-BANDEJA §14 (`inbox-chat.ts`, `inbox-tools.ts`).

## 13. Consola de plataforma

Superadministración separada de los roles de inmobiliaria. Contratos en `packages/contracts/src/platform.ts`;
permisos en `PLATFORM_ROUTE_POLICIES` (la API no arranca si una ruta de `/platform` no lo declara); módulo
`apps/api/src/modules/platform`.

- **Quién**: usuario de Better Auth con fila vigente en `platform_admins` (sin `tenant_id`), concedida SOLO
  por la CLI del servidor (`npm run plataforma:admin -- --email …`, `--revocar`, `--listar`; en producción
  `docker compose -f infra/docker/compose.yaml run --rm migrate node dist/platform-admin.mjs --email …`).
  Sin 2FA, `/platform/*` responde `403 MFA_SETUP_REQUIRED`.
- **Paridad**: sin sesión, usuario de inmobiliaria, API key o Bearer → el mismo 404 que una ruta inexistente
  (los intentos autenticados quedan en `audit_log` como `access.denied`). Toda escritura → `audit_log` con
  `actor_type = 'platform'` (`GET /platform/audit-log`).
- **Rutas**: `/platform/me` y `/overview`; solicitudes del formulario público (`/partner-requests`: listar,
  detalle sin IP, estado `new|contacted|rejected`, `POST /:id/approve` que crea tenant + admin SIN contraseña
  en modo invitación y envía el correo; 409 si el slug o el correo ya existen); inmobiliarias (`/tenants`,
  `PATCH /tenants/:id` con `portalEnabled` y límites, `suspend`/`reactivate`, `resend-invite`); moderación
  ([MULTIMEDIA](MULTIMEDIA.md) §10.3) y sección IA.

**Visibilidad pública**: `tenants_public_select` (`app_public`) solo deja ver inmobiliarias activas con
`portal_enabled`; las vistas `public_catalog_*` heredan el filtro.

## 14. Comprobación de contrato con datos reales

`node dist/contratos.mjs` (fuente en `apps/api/src/cli/contratos.ts` y `contratos/`). Se corre **después de
cada despliegue**, con la API en marcha: `docker compose $C exec -T api node dist/contratos.mjs`. Un dato
real (p. ej. un lead sin número) puede sacar una respuesta del esquema y la web la rechazaría, algo que las
pruebas con la semilla no ven.

Por cada inmobiliaria activa llama a los servicios de lectura del panel (lista en `checks.ts`) y valida
cada respuesta con el esquema de `packages/contracts` con el que la web la lee. Solo lectura (scope de
administrador de ESA inmobiliaria con RLS y transacción `READ ONLY`); el informe no lleva datos
personales. Salida `contratos OK (N inmobiliarias, M consultas)` o `contratos FALLAN …` (código 1);
`--inmobiliaria=<uuid>` limita a una; para agregar una lectura, una entrada en `CHECKS`. Prueba:
`tests/cli/contratos.int.test.ts`.
