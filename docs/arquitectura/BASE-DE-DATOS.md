# Base de datos

> **En corto:** PostgreSQL 18 + pgvector con RLS forzada por `tenant_id`, seis roles de base de datos, migraciones drizzle-kit más SQL propio para RLS, vistas y permisos.
> **Diagrama:** [datos (entidad-relación)](../diagramas/datos.md)
> §2 no lista todas las tablas (copiloto, grupos, spam, avisos): la referencia completa es `apps/api/src/db/schema/` y el diagrama.

PostgreSQL 18 (`pgvector/pgvector:0.8.7-pg18-trixie`) con Drizzle ORM + postgres.js. Código en `apps/api/src/db/`.

## 1. Resumen

- Tablas de negocio en `public`, las de Better Auth en el esquema `auth` y pg-boss en `pgboss` (`0007_pgboss_schema`).
- Multi-tenant por `tenant_id` con **Row Level Security forzada** y contexto por transacción.
- 6 roles (§3). Migraciones con drizzle-kit (`apps/api/src/db/migrations`); RLS, funciones y triggers en
  migraciones SQL personalizadas.

## 2. Modelo de datos

```mermaid
erDiagram
  tenants ||--o{ users : "miembros"
  auth_user ||--|| users : "id (perfil)"
  tenants ||--o{ owners : ""
  tenants ||--o{ properties : ""
  owners |o--o{ properties : "owner_id"
  tenants ||--o{ leads : ""
  leads ||--o{ conversations : ""
  conversations ||--o{ messages : ""
  conversations ||--o| conversation_context : "contexto del Empleado IA"
  leads ||--o{ appointments : ""
  leads |o--o{ escalations : ""
  tenants ||--o{ documents : ""
  documents ||--o{ document_chunks : "embedding vector(1536)"
  tenants ||--o{ whatsapp_channels : "evolution | meta | twilio"
```

Tablas por archivo de `src/db/schema/`: `tenants.ts` (tenants, users, contadores, `api_keys`,
`tenant_automations`, `excluded_contacts`, `integration_settings`, `audit_log`, `tenant_usage`), `properties.ts`
(owners, properties, `property_media`; ver `MULTIMEDIA.md`), `leads.ts` (leads, conversations, messages,
`conversation_context`, `lead_memory`, `lead_merges`), `appointments.ts` (citas, escalaciones), `documents.ts`
(`document_chunks`, HNSW coseno m=16, ef_construction=64), `whatsapp.ts` (canales, `inbound_dedup`,
`pending_messages`, `notification_logs`, `spam_numbers`), `monitor.ts`, `webhooks.ts`, `outbox.ts`,
`rate-limit.ts` (UNLOGGED), `geo.ts`, `platform.ts`, `consents.ts`, `data-rights.ts`, `external-sync.ts`,
`imports.ts`, `assistant.ts`, `auth.ts` (Better Auth + `two_factor`, `login_throttle`, `auth_event`,
`known_device`) y `catalog.ts` (vistas `public_catalog_tenants` y `public_catalog_properties`, `.existing()`).

Valores permitidos de cada CHECK: `packages/contracts/src/enums.ts` (fuente única; el esquema Drizzle los importa de `@inmobiliaria/contracts`).

Convenciones: ids `uuid` con `gen_random_uuid()`; dinero `numeric(15,2)`; fechas `timestamptz`;
`created_at`/`updated_at` `NOT NULL DEFAULT now()` (`updated_at` lo mantiene `set_updated_at`).

### Better Auth

Tablas generadas con el adaptador Drizzle de Better Auth (`provider: 'pg'`, `schemaName: 'auth'`,
`generateId: 'uuid'`, `timestamptz`). `public.users` es el perfil de negocio: `users.id` = `auth.user.id`
(`ON DELETE CASCADE`), `tenant_id`, `role` (`admin|agent|read_only`), `is_active`. Better Auth corre con el pool
de `app_admin` (único rol con acceso a `auth`; hash en `src/lib/password.ts`). Los plugins que agreguen
columnas o tablas necesitan una migración nueva.

## 3. Roles y conexiones

| Rol | Login | RLS | Uso | Variable |
|---|---|---|---|---|
| `inmo_owner` | sí | sujeto (sin BYPASSRLS) | Dueño de la base, tablas y funciones; **solo migraciones** | `DATABASE_OWNER_URL` |
| `app_user` | sí | **sujeto** | Toda petición de usuario/tenant (`withTenant`) | `DATABASE_URL` |
| `app_admin` | sí | BYPASSRLS | Better Auth, registro de tenants, webhooks previos al tenant, jobs entre tenants (`withSystem`), seed | `DATABASE_ADMIN_URL` |
| `app_media` | sí | sujeto (NOBYPASSRLS, NOINHERIT) | Servicio `media`: permisos mínimos por columna (`property_media` sin borrar, `properties` en lectura, `messages.media`, `contact_avatars`) y sus colas de pg-boss | `DATABASE_MEDIA_URL` |
| `app_report` | no | sujeto | Chat text-to-SQL del dashboard (`runReportQuery`) | — |
| `app_public` | no | sujeto | Catálogo público `/p/:slug` (`withPublicCatalog`) | — |

- `app_user` es miembro de `app_report` y `app_public` con `INHERIT FALSE, SET TRUE`: puede hacer
  `SET LOCAL ROLE` pero **no hereda** sus permisos ni sus políticas.
- El runner (`npm run db:migrate`, servicio `migrate`) crea/actualiza los roles en cada ejecución si existe
  `DATABASE_SUPERUSER_URL` (contraseñas en `infra/docker/.env`); sin `DATABASE_MEDIA_URL`, `app_media` se crea NOLOGIN.
- Bootstrap endurecido: la base pertenece a `inmo_owner`; `CONNECT` solo para `app_user`/`app_admin`;
  `REVOKE ALL ON SCHEMA public FROM PUBLIC`; `pg_catalog.set_config` sin `EXECUTE` para `PUBLIC`, para que una
  consulta de reportes no pueda cambiar `app.tenant_id`. La API nunca recibe `DATABASE_OWNER_URL` ni `DATABASE_SUPERUSER_URL`.
- **Topes por rol** (`ROLE_TIMEOUTS`, `src/db/migrator.ts`): `app_user` 30 s de `statement_timeout` y 60 s de
  `idle_in_transaction_session_timeout`; `app_admin` 5 min; `inmo_owner` sin tope. En una base gestionada se
  fijan a mano, igual que roles, extensiones y el `REVOKE` de `set_config`.

## 4. Modelo de RLS

La RLS sigue la matriz de `packages/contracts/src/permissions.ts` (`docs/seguridad/PERMISOS.md` §4).
`audit_log` es solo inserción y está encadenada con hash (`verify_audit_chain(tenant)`); `tenant_usage` se
escribe solo con `consume_tenant_quota` y `record_usage_alert`.

`withTenant(appDb, { tenantId, userId, role }, fn)` (`src/db/tenant.ts`) abre una transacción con `app_user` y fija
con `set_config(..., true)` (local a la transacción) `app.tenant_id`, `app.user_id` y `app.role`. Las políticas usan `app_tenant_id()`, `app_user_id()`, `app_role()`,
`app_can_write()` (admin|agent) y `app_is_admin()`: funciones `STABLE`, sin `SECURITY DEFINER`. **Sin
`app.tenant_id` no se ve ninguna fila.** Todas las políticas llevan `TO <rol>` explícito. Las tablas tienen RLS
**habilitada y forzada** (también para el dueño), salvo `tenant_counters` (solo la escriben triggers `SECURITY
DEFINER`).

Un `UPDATE` de migración (corre como `inmo_owner`) no ve filas por la RLS forzada: para un relleno,
`NO FORCE ROW LEVEL SECURITY` → relleno → `FORCE ROW LEVEL SECURITY` en la misma migración.

**Rendimiento:** las funciones de contexto van en `(SELECT public.app_tenant_id())` (un *initplan* por consulta).
Por eso (1) los índices de listados deben cubrir el `ORDER BY` completo, con `id` de desempate; (2) bajo RLS un
predicado del usuario solo entra a un índice si sus funciones son `LEAKPROOF` (`ILIKE '%x%'`, `unaccent` y `||`
no lo son); (3) una subconsulta correlacionada en una política corre por fila: usar `tenant_id IN (SELECT …)`.

Matriz para `app_user` (`members` = cualquier rol del tenant, `writers` = admin|agent, `admins` = admin):

| Tabla | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `tenants` (por `id`) | members | — | admins (solo `name, slug, logo_url, settings, public_settings, bot_prompt`) | — |
| `users` | members | admins | admins, o el propio usuario si es writer (trigger impide cambiar `role/is_active/email/tenant_id`) | admins |
| `properties`, `leads` | members | writers | writers | admins |
| `owners`, `owner_availability`, `conversations`, `messages`, `conversation_context`, `lead_property_views`, `appointments`, `escalations`, `escalation_attachments`, `property_media` | members | writers | writers | writers |
| `documents`, `document_chunks`, `excluded_contacts` | writers | writers | writers | writers |
| `whatsapp_channels` | writers | admins | admins | admins |
| `whatsapp_numbers`, `tenant_automations`, `api_keys`, `integration_settings`, `webhook_endpoints` | members / admins | admins | admins | admins |
| `notification_logs`, `audit_log` | admins | writers | — | — |
| `conversation_reads`, `dashboard_chat_messages` | propio (tenant **y** `user_id`) | propio | propio | propio |
| `webhook_deliveries`, `assistant_configs`, `assistant_config_versions` | admins | admins | admins (versiones: nadie) | — |
| `subscriptions`, `tenant_usage`, `monitor_process_logs`, `pending_messages` | admins | — | `pending_messages`: admins | — |
| `inbound_dedup`, `spam_numbers`, `tenant_counters` | — (solo `app_admin`) | — | — | — |

`read_only` no escribe (UPDATE/DELETE afectan 0 filas, INSERT falla con 42501), salvo su historial en
`dashboard_chat_messages`. Claves M2M: `withTenant` con `userId: null` y rol `agent` o `read_only` según sus scopes.

### Catálogo público (sin `anon`)

`tenants` contiene datos sensibles, así que lo público no la lee directamente:

- Vistas `security_invoker` `public_catalog_tenants` (id, name, slug, logo_url, public_settings, contact_phone) y
  `public_catalog_properties` (propiedades `active` y `reserved` con columnas públicas + `tenant_slug` +
  `status`), leídas por `app_public` (`withPublicCatalog`: transacción READ ONLY + `SET LOCAL ROLE app_public`).
  `app_public` solo tiene `SELECT` de columnas públicas de `tenants` y `properties`, y en `property_media` solo
  filas `ready`; no lee `users`. Una vista nueva debe partir de la última migración que la redefinió.
- **Contacto público obligatorio:** la política de `tenants` exige `tenant_has_public_contact(public_settings)`
  (`whatsapp_contact` o `contact_phone`, E.164). Sin número válido la inmobiliaria y, por herencia, sus
  propiedades y medios no se ven (portal, `/p/:slug`, sitemap). `contact_phone` nunca es el teléfono de un usuario.
- **Ubicación publicable:** `app_public` NO lee `address`, `latitude` ni `longitude`: lee las columnas
  GENERADAS `public_address` (solo con ubicación `exact`), `public_latitude` y `public_longitude` (exactas, o el
  centro de la celda con ubicación aproximada; igual que `approximateCell` de `contracts/geo-public.ts`). La
  vista las publica con los nombres de siempre; no están en el esquema Drizzle.
- **Catálogo apagado:** `tenants_public_select` exige además `catalog_enabled` distinto de `false` (sin la clave
  = encendido), `tenants.status = 'active'` y `portal_enabled`.
- **«Reservada»:** la política `properties_public_select`, la vista y los índices parciales del portal
  (`idx_properties_public_*`) usan el MISMO texto `status IN ('active', 'reserved')` para que el planificador
  los use. Lo que se ofrece como disponible (Wasi, similares, asistente) filtra `status = 'active'`.
- `settings`, `bot_prompt`, `plan`, credenciales, correos y dueños nunca son visibles. No hay `SECURITY
  DEFINER` ni políticas para roles anónimos.

### Reportes del dashboard (text-to-SQL)

`runReportQuery(appDb, ctx, sql)` (`src/db/ops/report-query.ts`): transacción READ ONLY como `app_user` con el
contexto del tenant → `SET LOCAL ROLE app_report` → `statement_timeout` → `select … from (<consulta>) limit $n`.
`app_report` solo tiene `SELECT` sobre la lista blanca de `modules/dashboard/schema-description.ts` (`appointments`
sin `approval_token`), con RLS por tenant; nunca `api_keys`, `whatsapp_channels`, `integration_settings`,
`audit_log`, `tenants`, `auth.*` ni `set_config`. La API valida además que la consulta sea solo SELECT.

## 5. Funciones y triggers

| Objeto | Descripción |
|---|---|
| `update_updated_at()` + `set_updated_at` | En todas las tablas con `updated_at` |
| `next_tenant_counter(tenant, kind, at_least)` | Bloqueo de fila en `tenant_counters`: números únicos y consecutivos; si la transacción se revierte, el contador también |
| `generate_property_code()` / `set_escalation_ticket_number()` | `PROP-00001` y `ESC-00001` por tenant (`UNIQUE(tenant_id, …)`); un `PROP-n` manual adelanta el contador |
| `enforce_property_plan_limit()` | No bloquea: con `PLAN_LIMITS_ENABLED` los límites los aplica la API |
| `users_guard_privileged_columns()` | Un no-admin no cambia `role`, `is_active`, `email`, `tenant_id` |
| `search_properties_flexible(...)` / `_count(...)` | Solo activas; ciudad con `unaccent` + ILIKE; zona contra zone/title/address; orden `is_featured DESC, created_at DESC, id DESC` |
| `match_documents(embedding, tenant, 0.75, 3)` | Coseno solo sobre documentos `ready`; invoker (aplica RLS) |
| `record_usage_alert(métrica, período, umbral)` | `SECURITY DEFINER`; devuelve `true` solo si el umbral del mes es nuevo |
| `apply_tenant_rls(tabla, select, insert, update, delete, col)` | Ayudante de migraciones: habilita y fuerza RLS, concede a `app_user` y crea las 4 políticas |
| `assistant_published_version_id()` / `assistant_runtime_config()` | `SECURITY DEFINER`, `STABLE`, `search_path` fijo: versión PUBLICADA del asistente de `app_tenant_id()` (nunca el borrador). `EXECUTE` solo `app_user` |
| `search_normalize(texto)` / `search_like_pattern(texto)` | `unaccent(lower(…))` `IMMUTABLE` para las columnas generadas `search_text`/`search_address`, y el patrón LIKE con `%`, `_` y `\` escapados |

Los triggers `SECURITY DEFINER` solo escriben en `tenant_counters`. **Índices de escala:** los listados llevan
índices que cubren el `ORDER BY` completo con `id` de desempate (definidos en `src/db/schema/` y las migraciones).

**Columnas de búsqueda** (generadas y fuera del esquema Drizzle): `leads.search_text`, `owners.search_text`,
`properties.search_text` (la expone `public_catalog_properties`), `properties.search_address` (solo panel) y
`escalations.search_text`; se consultan con `src/db/ops/text-search.ts`. `properties.has_public_image` (lo
mantienen triggers) = tiene al menos una foto publicable; el catálogo filtra por él.

### Retención (mantenimiento `cleanup`)

Por lotes de 5 000 filas (máx. 100 por corrida): `inbound_dedup` (`JOB_INBOUND_DEDUP_TTL_HOURS`, Stripe ≥ 96 h),
`outbox_events` procesados o muertos (`JOB_OUTBOX_RETENTION_DAYS`, 30) y `monitor_process_logs`
(`JOB_MONITOR_LOG_RETENTION_DAYS`, 90). `webhook_deliveries` y los datos de autenticación tienen su propia purga.
**No** se purgan `audit_log`, `notification_logs` ni `consent_records` (evidencia); ver `ESCALA.md` §4.

## 6. Migraciones

```
npm run db:generate     # drizzle-kit: genera SQL desde schema/ (no usa la base)
npm run db:migrate      # bootstrap (si hay DATABASE_SUPERUSER_URL) + migraciones como inmo_owner
npm run db:seed         # datos de desarrollo (apps/api/src/db/seed/README.md)
```

En Docker, el servicio one-shot `migrate` corre antes de `api`; el runner toma un advisory lock y es
idempotente. Nunca usar `drizzle-kit push/migrate`.

### Cómo agregar un cambio

1. Editar/crear el archivo en `src/db/schema/` (y `packages/contracts/src/enums.ts` si hay CHECK nuevos).
2. `npm run db:generate -- --name <descripcion>` y **revisar** el SQL generado.
3. Si la tabla es de tenant, crear una migración personalizada (`npx drizzle-kit generate --custom --name
   <tabla>_rls` en `apps/api`) con:
   - `SELECT public.apply_tenant_rls('public.<tabla>', 'members', 'writers', 'writers', 'writers');`
   - `CREATE TRIGGER set_updated_at BEFORE UPDATE … EXECUTE FUNCTION public.update_updated_at();` si tiene `updated_at`.
   - Si el chat del dashboard debe leerla: `GRANT SELECT` a `app_report` + política `FOR SELECT TO app_report`.
   - `app_admin` recibe permisos por default privileges; `app_user` **no** (se conceden explícitamente).
   - Separar sentencias con `--> statement-breakpoint` (nunca dentro de comentarios).
4. `npm run db:migrate` y las pruebas de `tests/db/` (fallan si una tabla queda sin RLS forzada, sin trigger de
   `updated_at` o con políticas para `PUBLIC`). Nunca editar una migración ya aplicada: crear una nueva.

## 7. Pruebas

`apps/api/tests/db/` (`TEST_DATABASE_NAME=inmobiliaria_<x>_test npx vitest run tests/db/<archivo>.test.ts
--maxWorkers=2`): el setup crea la base desde cero (requiere `DATABASE_SUPERUSER_URL`), migra, siembra y la borra.
Cubren aislamiento RLS por tabla, permisos por rol, catálogo público, `app_report` y estructura de seguridad.

## 8. Diseño y tablas por dominio

- Moneda y país por defecto `COP` / `Colombia`. Las claves a `users` usan `ON DELETE SET NULL`; las hijas de
  `tenants`, `ON DELETE CASCADE`. Las credenciales de WhatsApp van cifradas con AES-256-GCM.

### Plataforma y evidencia de autorizaciones

- `platform_admins` (`user_id` → `auth.user`, `role` = `superadmin`, `revoked_at`): RLS habilitada sin políticas,
  NO forzada (la escribe el dueño desde la CLI). `partner_requests` (sin tenant): RLS forzada sin políticas.
  `tenants.status`, `suspended_*` y `portal_enabled` quedan fuera del UPDATE de `app_user` (la inmobiliaria no se
  reactiva ni se publica sola); `audit_log.actor_type` admite `platform`.
- `consent_records`: una fila por autorización de datos (Ley 1581): `subject_type` + `subject_id` (sin FK: la
  prueba sobrevive a la supresión del titular), `purpose`, `channel`, `consent_version` + `text_sha256`,
  `document`, `ip`, `user_agent`. `tenant_id` NULL = ante la plataforma. El trigger `consent_records_guard`
  rechaza UPDATE, DELETE y TRUNCATE incluso al dueño (salvo la cascada al borrar un tenant).

### Importación masiva

`data_imports` (por archivo: entidad, estado, mapeo, progreso y la declaración de autorización de los leads),
`data_import_files` (original en `bytea`, temporal) y `data_import_rejections`. Una importación en curso por
tenant (índice `idx_data_imports_one_active`). RLS `writers`. Detalle: `IMPORTACION.md`.

### Asistente configurable

- `assistant_configs` (PK `tenant_id`): borrador `draft` (jsonb ≤ 64 KB), `draft_revision` (concurrencia
  optimista: 409 `DRAFT_CONFLICT`) y el puntero `published_version_id`. RLS solo admin; sin DELETE.
- `assistant_config_versions`: `number` único por tenant, `schema_version`, `config`, `note` obligatoria (3–300),
  `source` `seed|publish|restore`. **Inmutable**: `app_user` solo SELECT/INSERT (admin) y el trigger
  `assistant_config_versions_guard` rechaza UPDATE/DELETE a todos (también al dueño), salvo la cascada del tenant.
- El pipeline lee con `assistant_runtime_config()` (§5); la conversión a nodos vive en `upgradeAssistantConfig`
  (contracts).

### Números de WhatsApp (bandejas) y resumen de la bandeja

Diseño: `CANALES-Y-BANDEJA.md` §2 y §11.
- `whatsapp_numbers`: bandeja = número E.164 (`phone_e164`, NULL mientras una vía QR nueva no se escanea), único
  entre los vigentes (`archived_at IS NULL`); un predeterminado por tenant, `active_channel_id`, `test_mode` +
  `test_contacts` (≤ 10), `warmup_until`.
- `whatsapp_channels` = VÍAS: `number_id` obligatorio en WhatsApp y nulo en Instagram/Messenger (CHECK
  `whatsapp_channels_number_check`), `templates_state` (plantillas de Meta) y `quality_rating`.
- `tenants.whatsapp_numbers_limit` (1–50, por defecto 1; lo fija la plataforma): lo hace cumplir el trigger
  `whatsapp_numbers_guard`, que también exige que la vía activa sea del mismo número y tenant.
- `conversations` guarda el resumen para la bandeja (`last_message_*`, `last_inbound_*`, `taken_by/taken_at`,
  `reopen_sent_at`), mantenido por el trigger `messages_conversation_summary` (AFTER INSERT de `messages`; un
  mensaje más viejo no pisa el resumen). `messages.channel_id` = vía de entrada/salida.
- `conversation_reads (user_id, conversation_id)`: «leído hasta» personal. `excluded_contacts.source` admite
  `opt_out` (sin proactivos; el pipeline sí responde).

## 9. Notas operativas

- Planes: el catálogo (`packages/contracts/src/billing.ts`) tiene solo `esencial`; los CHECK aceptan además `premium`.
- pg-boss crea el esquema `pgboss` en la migración `0007_pgboss_schema` (`inmo_owner` lo crea y da `USAGE, CREATE` a `app_admin`).
