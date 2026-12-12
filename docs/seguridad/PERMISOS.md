# Paridad de permisos

> **En corto:** tres roles (`admin`, `agent`, `read_only`) más API keys, el servicio de IA y el
> público; lo que un actor no ve responde 404 y lo que ve sin poder hacerlo, 403. La misma matriz
> gobierna el panel, la API, el copiloto y las API keys. **Diagrama y resumen por rol:**
> [seguridad](../diagramas/seguridad.md).

Fuente única de verdad: `packages/contracts/src/permissions.ts` (recursos, permisos, roles,
actores y campos) y `packages/contracts/src/route-policies.ts` (permiso de cada ruta). La
consumen la API (autorización, redacción de campos, tiempo real), la web (menús, rutas, botones)
y los tests. Las tablas de la sección 8 se **generan** desde la matriz:
`apps/api/tests/security/permissions-doc.test.ts` falla si el documento no coincide (regenerar
con `WRITE_PERMISOS_DOC=1 npx vitest run tests/security/permissions-doc.test.ts` en `apps/api`).
Marco: ISO/IEC 27001:2022 Anexo A (A.5.15, A.5.18, A.8.3, A.8.12, A.8.15/16) y OWASP ASVS 5 (V8).

## 1. Modelo

- **Permiso** = `<recurso>:<acción>`. Cada recurso tiene un permiso de **visibilidad**
  (`RESOURCE_VISIBILITY`, normalmente `<recurso>:read`).
- **Actores**: `admin`, `agent` (asesor), `read_only`, API key `read` (actúa como `read_only`),
  API key `write`/`*` (actúa como `agent`, nunca admin; solo mientras su creador siga siendo
  admin), servicio de IA (M2M, `/internal/bot/*`: solo la clave de servicio de la IA +
  `X-Tenant-Id`; una API key recibe el mismo 401 genérico que una credencial inexistente) y
  público anónimo (catálogo, SEO, webhooks firmados).
- **Decisión** (`decideAccess`): el actor no ve el recurso, `404` genérico; lo ve pero no puede
  la acción, `403` genérico; si no, permitido. Después vienen validación (400), plan (402) y RLS.
- Las **API keys** solo pueden invocar `PUBLIC_API_OPERATIONS`
  (`packages/contracts/src/public-api.ts`): fuera de ese registro, `404`; scope insuficiente,
  `403`; la respuesta se recorta al esquema público de la operación (falla cerrado con `500`).
- **Toda ruta declara su permiso**: `createApp` llama `assertRoutePolicies` y no arranca si una
  ruta de `/v1` no está en `API_ROUTE_POLICIES` (o si la tabla tiene rutas que ya no existen).
  Las rutas fuera de `/v1` se declaran por grupo (`EXTERNAL_ROUTE_GROUPS`). Un módulo nuevo debe
  añadir sus rutas a `route-policies.ts`; el test exhaustivo las recorre solo.

### Decisiones de la matriz

| Rol | Ve | No ve (404) | Ve sin poder (403) |
|---|---|---|---|
| admin | todo | — | — |
| agent | operación diaria, documentos, contactos excluidos, directorio del equipo, configuración general (lectura), canales de WhatsApp (sin detalles técnicos) | facturación, automatizaciones, API keys, auditoría, integraciones, monitor, configuración del Empleado IA y del copiloto | borrar propiedades/leads, gestionar equipo, editar configuración, administrar canales (QR/estado/plantillas) |
| read_only | dashboard y su chat IA, propiedades, propietarios, leads, conversaciones, escalaciones, citas, directorio del equipo (contactos enmascarados), estado de los canales (sin datos técnicos) | toda la configuración de la inmobiliaria, documentos, contactos excluidos, importación, facturación, API keys, auditoría, integraciones, monitor | cualquier escritura (salvo su historial personal del chat IA) y su propio perfil (como en RLS) |
| API key read | lo mismo que read_only, solo en las operaciones públicas | todo lo demás | escrituras públicas |
| API key write | lo mismo que agent, solo en las operaciones públicas | todo lo demás | — |

Contactos: `read_only` y las API keys `read` reciben teléfonos y correos **enmascarados**
(`+57••••••67`, `a•••@•••`) en todas las respuestas y eventos. Para obtener contactos por API
hace falta una clave `write`: una clave de solo lectura filtrada no expone la base de clientes.

## 2. Dónde se aplica

| Capa | Mecanismo | Archivo |
|---|---|---|
| API /v1 | `requireAuth` → límites → `deniedAccessAudit` → `authorizeRoute` → `redactResponse` | `apps/api/src/app.ts`, `middleware/authorize.ts`, `middleware/access-audit.ts` |
| API, arranque | `assertRoutePolicies(app)` | `middleware/authorize.ts` |
| API, tiempo real | eventos filtrados por recurso visible + redacción | `realtime/routes.ts` |
| API, chat IA | filas y texto con contactos enmascarados para read_only | `modules/dashboard/routes.ts` |
| API, archivos | `/media` privados: originales nunca; documentos y adjuntos solo con sesión del tenant y permiso | `routes/media.ts` |
| Base de datos | RLS alineada (migración `0013`) + auditoría a prueba de manipulación | `db/migrations/0013_permissions_parity_security.sql` |
| Web | `can()`/`canSee()` sobre la matriz; rutas no permitidas → 404 de raíz | `features/auth/*`, `features/shell/nav-items.ts`, `features/settings/settings-nav.ts`, `features/connectors/connectors-nav.ts`, `features/assistant-config/tabs.ts` |

## 3. Política de errores sin fuga de información

Cuerpos **constantes** (`apps/api/src/middleware/error-handler.ts`):

```jsonc
// 404: ruta inexistente, registro inexistente, registro de otro tenant o módulo oculto al rol
{ "success": false, "error": { "code": "NOT_FOUND", "message": "Recurso no encontrado" } }
// 403: el actor ve el recurso pero no puede la acción (no nombra roles, permisos ni scopes)
{ "success": false, "error": { "code": "FORBIDDEN", "message": "No tienes permiso para esta acción" } }
// 401: sin credencial, inválida, revocada, vencida o huérfana (fuera de /auth/*)
{ "success": false, "error": { "code": "UNAUTHORIZED", "message": "Debes iniciar sesión o usar una credencial válida" } }
```

| Petición | Actor | Respuesta |
|---|---|---|
| `GET /v1/billing` | agent | 404 (idéntico a `GET /v1/no-existe`) |
| `POST /v1/users/invite` | agent | 403 |
| `DELETE /v1/properties/:id` | agent | 403 antes de buscar el registro (no revela si existe) |
| `GET /v1/properties/<id de otro tenant>` | admin | 404 (idéntico al de un id inexistente) |
| `GET /v1/users` | API key | 404 (fuera del registro público) |
| `POST /v1/leads` | API key `read` | 403 |
| `GET /v1/whoami` | API key revocada | 401 |
| `GET /media/<tenant>/properties/<id>/source.jpg` | cualquiera | 404 (original con EXIF/GPS) |

Además:
- Sin nombres de tablas ni restricciones en `details`, sin stack traces, sin eco de la ruta en el
  404, sin versión en `/health` (la ve el admin en `GET /v1/monitor/tool-health`), sin `X-Powered-By`.
- Validación: los issues de Zod solo traen `path`, `message` y `code` (nunca el valor enviado).
- `TENANT_MISMATCH` del bot-gateway se responde como `403` genérico (el código solo queda en logs).
- Las comprobaciones de permiso van antes de tocar la base: "no permitido" y "no existe" tardan
  lo mismo; la auditoría de denegados se escribe sin esperar.
- Identificadores: UUID aleatorios; listados y conteos solo incluyen el tenant de la sesión (RLS);
  el código `PROP-00001` es por tenant y no sirve para acceder.

## 4. Base de datos (migraciones `0012_permissions_parity` y `0013_permissions_parity_security`)

- **RLS = matriz**: `documents`, `document_chunks` y `excluded_contacts` sin lectura para
  read_only; `tenant_automations`, `subscriptions`, `notification_logs` y `tenant_usage` solo
  admin (además de `api_keys`, `integration_settings`, `audit_log`, monitor). Probado en
  `apps/api/tests/db/permissions-parity.test.ts`.
- **WhatsApp:** `whatsapp_numbers` (bandejas) y `whatsapp_channels` (sus vías) los leen todos los
  roles del tenant (`whatsapp:read`); solo admin los escribe. Para asesor y solo lectura la API
  redacta `externalId`, `lastError`, `webhookUrl`, `sharedWebhookUrl` y `testContacts`
  (`FIELD_POLICY.whatsapp`); las credenciales van cifradas y nunca salen. Conectar, desvincular,
  borrar y elegir vía exigen `whatsapp:manage` (asesor y solo lectura: 403; API keys y otra
  inmobiliaria: 404). `conversation_reads` es personal (`app.user_id`).
- **audit_log a prueba de manipulación**: sin UPDATE/DELETE/TRUNCATE para `app_user` y
  `app_admin`; un trigger lo rechaza incluso a roles que ignoran RLS (solo se permite el borrado
  en cascada al eliminar un tenant); cadena de hash por tenant (`chain_seq`, `prev_hash`,
  `row_hash = sha256(prev ‖ fila)`, cabezas en `audit_chain_heads`) y `verify_audit_chain(tenant)`.
  `actor_user_id` no tiene FK: el rastro sobrevive al borrado del usuario. No usar
  `INSERT … ON CONFLICT` en `audit_log` (el trigger avanza la cadena antes del conflicto).
- **Accesos denegados**: toda respuesta 403/404 de un actor autenticado en `/v1` deja
  `audit_log.action = 'access.denied'` (método + patrón de ruta, estado, rol, vía API key), sin
  ids ni cuerpo; como mucho una fila por actor+ruta+estado por minuto.
- **Cuotas**: `tenant_usage` + `consume_tenant_quota(métrica, límite)` (SECURITY DEFINER, tenant
  del contexto; nadie puede escribir ni reiniciar su contador).

## 5. Recursos: límites del plan, cuotas y tamaños

Los límites de plan (suscripción, propiedades/usuarios/leads, almacenamiento, IA del panel) solo
aplican con `PLAN_LIMITS_ENABLED=true`; apagado (por defecto) nunca hay 402 de plan, no se marcan
leads «fuera de plan» ni hay avisos de umbral, y la web oculta cuotas y, sin Stripe, Facturación.
La tasa y los tamaños por archivo aplican siempre.

| Límite | Dónde | Respuesta |
|---|---|---|
| Suscripción no activa (Stripe configurado) | altas de propiedades, leads, usuarios, subidas, IA del panel | 402 `PLAN_LIMIT`, `details.reason = subscription` |
| Propiedades / usuarios / leads del mes | `planGuard` + servicio + trigger de BD | 402 `PLAN_LIMIT`, `reason = limit` (`N/M`) |
| Almacenamiento | creación de subida tus (`Upload-Length`), subida simple, documentos, adjuntos | 402 `PLAN_LIMIT`, `resource = storageBytes` |
| IA del panel (por tenant y día) | extracción, chat del dashboard, prompt del asistente, chat del monitor | 402 `PLAN_LIMIT`, `resource = aiRequestsPerDay` |
| Tasa | por IP, tenant y API key (`rateLimitPerMinute`); extracción 10/min y chats 20/min por usuario | 429 + `Retry-After` |
| Páginas | `pageSize` ≤ 100 en listados; monitor ≤ 500; chat IA ≤ 100 filas | 400 |

El 402 solo lo ve quien tiene permiso para la acción (la autorización va antes). Los leads que
crea el Empleado IA por WhatsApp sobre el límite mensual no se bloquean: quedan
`leads.over_plan = true`, cuentan en `usage.leadsOverPlanThisMonth` y los administradores reciben
un correo por mes y umbral (80/100/150/200 %, `record_usage_alert`). Las altas manuales (panel o
API key) siguen con 402.

**Webhooks salientes:** `/v1/webhook-endpoints/*` usa `api_keys:manage` (solo admin; 404 para
agent, read_only y API keys). RLS de `webhook_endpoints` y `webhook_deliveries` solo `admins`; el
despachador escribe como `app_admin`. Destinos validados contra SSRF al guardar y en cada envío
(ver `docs/arquitectura/API.md` §11).

## 6. Web

- `features/auth/permissions.ts` delega en contracts (sin copia local).
- Menú, paleta de comandos y precarga: solo módulos visibles para el rol.
- Rutas no permitidas (`/monitor` para agent, `/properties/new` para read_only…): la misma 404 de
  raíz que una ruta inexistente, sin redirigir.
- Configuración, Conectores, Empleado IA y Mi cuenta: cada sección declara su permiso de lectura;
  las ocultas caen en la primera visible y un módulo sin ninguna da la 404 de raíz
  (`requireAnyPermission`). read_only solo ve Mi cuenta; el asesor ve en Configuración General,
  Equipo y roles, Bandeja y Privacidad, en Conectores solo Canales y en Empleado IA solo Conocimiento.
- Contactos enmascarados: se muestran tal cual y sin acciones de llamar/WhatsApp/correo.

**Foto del contacto en Leads:** `GET /v1/leads/:id/avatar` (`leads:read`) sirve la foto guardada
de la Bandeja. `avatarUrl` del lead se deja en null para solo lectura y cualquier API key
(`contactPhotoVisible` en `inbox/avatar-url.ts`, falla cerrado) y la ruta responde el 404
genérico a esos actores (`tests/modules/leads/lead-activity.int.test.ts`).

## 7. Límites conocidos

- Con almacenamiento S3/CDN, los archivos privados dependen de la política del bucket: `/media`
  solo protege el driver local.
- La redacción por clave cubre `phone`, `phoneNumber`, `email` y `contactPhones`; un campo nuevo
  con datos de contacto y otro nombre debe añadirse a `FIELD_POLICY`.
- El texto libre de los mensajes de WhatsApp no se enmascara para read_only.
- `tenants` es legible a nivel SQL para todo el tenant (la API oculta `/v1/tenant` a read_only);
  RLS no distingue columnas por rol.
- La cadena de hash empieza con la migración 0012: las filas anteriores quedan sin encadenar.
- Los contadores de tasa se comparten entre réplicas en PostgreSQL (`RATE_LIMIT_STORE=postgres`,
  por defecto en producción; tabla `rate_limit_buckets`); en desarrollo y pruebas, en memoria.

## 7.1 Rol de plataforma

El superadministrador de la plataforma no es un rol de inmobiliaria: vive en `platform_admins`
(usuario de Better Auth, sin tenant), lo concede solo la CLI del servidor con el rol dueño de la
base y exige 2FA. Sus rutas (`/platform/*`) tienen tabla propia (`PLATFORM_ROUTE_POLICIES`,
sección F) y para cualquier otro actor responden el 404 genérico; la web muestra la misma 404 de
raíz en `/plataforma`. Toda acción queda en `audit_log` con `actor_type = 'platform'`. Un
superadministrador que además es usuario de una inmobiliaria conserva ese rol en su panel: usar
una cuenta dedicada.

## 8. Tablas generadas

<!-- matriz:inicio (generado desde packages/contracts; no editar a mano) -->

### A. Recursos y permiso de visibilidad

| Recurso | Descripción | Visible con |
|---|---|---|
| `session` | Sesión e identidad | `session:read` |
| `dashboard` | Dashboard y chat IA | `dashboard:read` |
| `properties` | Propiedades y multimedia | `properties:read` |
| `owners` | Propietarios y horarios | `owners:read` |
| `leads` | Leads | `leads:read` |
| `conversations` | Conversaciones y mensajes | `conversations:read` |
| `escalations` | Escalaciones | `escalations:read` |
| `appointments` | Citas | `appointments:read` |
| `documents` | Documentos del Empleado IA | `documents:read` |
| `excluded_contacts` | Contactos excluidos | `excluded_contacts:read` |
| `team` | Equipo (directorio) | `team:read` |
| `profile` | Mi perfil | `profile:read` |
| `settings` | Configuración de la inmobiliaria | `settings:read` |
| `billing` | Facturación | `billing:read` |
| `whatsapp` | Canales de mensajería (WhatsApp, Instagram, Messenger) | `whatsapp:read` |
| `automations` | Automatizaciones | `automations:read` |
| `api_keys` | API keys | `api_keys:manage` |
| `audit` | Auditoría | `audit:read` |
| `integrations` | Integraciones | `integrations:manage` |
| `monitor` | Monitor | `monitor:view` |
| `imports` | Importación masiva (CSV/Excel) | `imports:manage` |
| `assistant` | Empleado IA (configuración) | `assistant:configure` |

### B. Matriz actor × permiso

| Permiso | Administrador | Asesor | Solo lectura | API key (read) | API key (write) |
|---|:-:|:-:|:-:|:-:|:-:|
| `session:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dashboard:read` | ✅ | ✅ | ✅ | — | — |
| `dashboard:chat` | ✅ | ✅ | ✅ | — | — |
| `properties:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `properties:write` | ✅ | ✅ | — | — | ✅ |
| `properties:delete` | ✅ | — | — | — | — |
| `owners:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `owners:write` | ✅ | ✅ | — | — | ✅ |
| `leads:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `leads:write` | ✅ | ✅ | — | — | ✅ |
| `leads:delete` | ✅ | — | — | — | — |
| `leads:export` | ✅ | — | — | — | — |
| `leads:export_list` | ✅ | ✅ | — | — | — |
| `conversations:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `conversations:write` | ✅ | ✅ | — | — | ✅ |
| `conversations:moderate` | ✅ | — | — | — | — |
| `escalations:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `escalations:manage` | ✅ | ✅ | — | — | ✅ |
| `appointments:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `appointments:write` | ✅ | ✅ | — | — | ✅ |
| `documents:read` | ✅ | ✅ | — | — | — |
| `documents:write` | ✅ | ✅ | — | — | — |
| `excluded_contacts:read` | ✅ | ✅ | — | — | — |
| `excluded_contacts:write` | ✅ | ✅ | — | — | — |
| `team:read` | ✅ | ✅ | ✅ | — | — |
| `team:manage` | ✅ | — | — | — | — |
| `profile:read` | ✅ | ✅ | ✅ | — | — |
| `profile:write` | ✅ | ✅ | — | — | — |
| `settings:read` | ✅ | ✅ | — | — | — |
| `settings:manage` | ✅ | — | — | — | — |
| `billing:read` | ✅ | — | — | — | — |
| `billing:manage` | ✅ | — | — | — | — |
| `whatsapp:read` | ✅ | ✅ | ✅ | — | — |
| `whatsapp:manage` | ✅ | — | — | — | — |
| `automations:read` | ✅ | — | — | — | — |
| `automations:manage` | ✅ | — | — | — | — |
| `api_keys:manage` | ✅ | — | — | — | — |
| `audit:read` | ✅ | — | — | — | — |
| `integrations:manage` | ✅ | — | — | — | — |
| `monitor:view` | ✅ | — | — | — | — |
| `imports:manage` | ✅ | ✅ | — | — | — |
| `assistant:configure` | ✅ | — | — | — | — |

### C. Cada ruta de /v1 × actor

`✅` permitido · `403` lo ve pero no puede la acción (cuerpo genérico) · `404` no existe para ese actor (cuerpo idéntico al de una ruta inexistente). Sin sesión: `401` genérico en todas.

| Método | Ruta | Permiso | Admin | Asesor | Solo lectura | API key read | API key write |
|---|---|---|:-:|:-:|:-:|:-:|:-:|
| GET | `/v1/agenda/preview` | `appointments:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/agenda/special-dates` | `appointments:read` | ✅ | ✅ | ✅ | 404 | 404 |
| DELETE | `/v1/agenda/special-dates/:date` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PUT | `/v1/agenda/special-dates/:date` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/agenda/visit-schedules` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/agenda/visit-schedules` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/agenda/visit-schedules/:id` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| PUT | `/v1/agenda/visit-schedules/:id` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/api-keys` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/api-keys` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| DELETE | `/v1/api-keys/:id` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| PATCH | `/v1/api-keys/:id` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/api-keys/:id/revoke` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/api-keys/:id/rotate` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/appointments` | `appointments:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| POST | `/v1/appointments` | `appointments:write` | ✅ | ✅ | 403 | 403 | ✅ |
| GET | `/v1/appointments/:id` | `appointments:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| PATCH | `/v1/appointments/:id` | `appointments:write` | ✅ | ✅ | 403 | 403 | ✅ |
| POST | `/v1/appointments/:id/approval` | `appointments:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/appointments/:id/cancel` | `appointments:write` | ✅ | ✅ | 403 | 403 | ✅ |
| POST | `/v1/appointments/:id/complete` | `appointments:write` | ✅ | ✅ | 403 | 403 | ✅ |
| POST | `/v1/appointments/:id/confirm` | `appointments:write` | ✅ | ✅ | 403 | 403 | ✅ |
| POST | `/v1/appointments/:id/escalate` | `appointments:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/appointments/:id/no-show` | `appointments:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/appointments/:id/reminders` | `appointments:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/appointments/:id/reschedule` | `appointments:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/appointments/calendar` | `appointments:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/appointments/free-slots` | `appointments:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/appointments/owner-availability` | `appointments:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/appointments/seen` | `appointments:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/appointments/unseen` | `appointments:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/assistant` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| PUT | `/v1/assistant/draft` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/assistant/draft/discard` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| PATCH | `/v1/assistant/draft/nodes/:node` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/assistant/knowledge/search-test` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/assistant/menus` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| PUT | `/v1/assistant/menus` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/assistant/publish` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/assistant/test-chat` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/assistant/test-chat/reset` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/assistant/usage` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/assistant/versions` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/assistant/versions/:id` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/assistant/versions/:id/restore` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/assistant/voice` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| PUT | `/v1/assistant/voice` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/assistant/voice/catalog` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/audit-log` | `audit:read` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/automations` | `automations:read` | ✅ | 404 | 404 | 404 | 404 |
| PATCH | `/v1/automations/:type` | `automations:manage` | ✅ | 404 | 404 | 404 | 404 |
| PUT | `/v1/automations/:type` | `automations:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/billing` | `billing:read` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/billing/checkout` | `billing:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/billing/plans` | `billing:read` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/billing/portal` | `billing:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/channels` | `whatsapp:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/channels` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| DELETE | `/v1/channels/:id` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| PATCH | `/v1/channels/:id` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/channels/:id/connect` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/channels/:id/disconnect` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/channels/:id/status` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/channels/:id/verify` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/consents` | `audit:read` | ✅ | 404 | 404 | 404 | 404 |
| DELETE | `/v1/conversations/:id` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/conversations/:id` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| PATCH | `/v1/conversations/:id` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/ai-reply` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/archive` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/conversations/:id/attachments` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/conversations/:id/block` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/block` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/bot/pause` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/bot/resume` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| PUT | `/v1/conversations/:id/labels` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/conversations/:id/messages` | `conversations:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| POST | `/v1/conversations/:id/messages` | `conversations:write` | ✅ | ✅ | 403 | 403 | ✅ |
| DELETE | `/v1/conversations/:id/messages/:messageId` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| PATCH | `/v1/conversations/:id/messages/:messageId` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/conversations/:id/messages/:messageId/delivery` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/conversations/:id/messages/:messageId/forward` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/conversations/:id/messages/:messageId/link-preview` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| PUT | `/v1/conversations/:id/messages/:messageId/reaction` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/messages/:messageId/restore` | `conversations:moderate` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/messages/:messageId/retry` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/conversations/:id/messages/:messageId/revisions` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| PUT | `/v1/conversations/:id/messages/:messageId/star` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/conversations/:id/not-spam` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/pin` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/conversations/:id/read` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/conversations/:id/release` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/restore` | `leads:delete` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/suggest-reply` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/take` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/template` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/typing` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/conversations/:id/unread` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/dashboard/chat` | `dashboard:chat` | ✅ | ✅ | ✅ | 404 | 404 |
| DELETE | `/v1/dashboard/chat/history` | `dashboard:chat` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/dashboard/chat/history` | `dashboard:chat` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/dashboard/reports` | `dashboard:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/dashboard/stats` | `dashboard:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/data-requests` | `leads:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/data-requests/:id/close` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/data-requests/:id/extend` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/documents` | `documents:read` | ✅ | ✅ | 404 | 404 | 404 |
| POST | `/v1/documents` | `documents:write` | ✅ | ✅ | 404 | 404 | 404 |
| DELETE | `/v1/documents/:id` | `documents:write` | ✅ | ✅ | 404 | 404 | 404 |
| GET | `/v1/documents/:id` | `documents:read` | ✅ | ✅ | 404 | 404 | 404 |
| PATCH | `/v1/documents/:id` | `documents:write` | ✅ | ✅ | 404 | 404 | 404 |
| POST | `/v1/documents/:id/reprocess` | `documents:write` | ✅ | ✅ | 404 | 404 | 404 |
| GET | `/v1/escalations` | `escalations:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| POST | `/v1/escalations` | `escalations:manage` | ✅ | ✅ | 403 | 403 | ✅ |
| GET | `/v1/escalations/:id` | `escalations:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| PATCH | `/v1/escalations/:id` | `escalations:manage` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/escalations/:id/assign` | `escalations:manage` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/escalations/:id/attachments` | `escalations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/escalations/:id/attachments` | `escalations:manage` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/escalations/:id/attachments/:attachmentId` | `escalations:manage` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/escalations/:id/close` | `escalations:manage` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/escalations/:id/notes` | `escalations:manage` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/escalations/:id/reopen` | `escalations:manage` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/escalations/:id/resolve` | `escalations:manage` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/events` | `session:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/excluded-contacts` | `excluded_contacts:read` | ✅ | ✅ | 404 | 404 | 404 |
| POST | `/v1/excluded-contacts` | `excluded_contacts:write` | ✅ | ✅ | 404 | 404 | 404 |
| DELETE | `/v1/excluded-contacts/:id` | `excluded_contacts:write` | ✅ | ✅ | 404 | 404 | 404 |
| GET | `/v1/geo/area` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/geo/nearby` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/geo/reverse` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/geo/search` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/imports` | `imports:manage` | ✅ | ✅ | 404 | 404 | 404 |
| POST | `/v1/imports` | `imports:manage` | ✅ | ✅ | 404 | 404 | 404 |
| GET | `/v1/imports/:id` | `imports:manage` | ✅ | ✅ | 404 | 404 | 404 |
| POST | `/v1/imports/:id/cancel` | `imports:manage` | ✅ | ✅ | 404 | 404 | 404 |
| POST | `/v1/imports/:id/confirm` | `imports:manage` | ✅ | ✅ | 404 | 404 | 404 |
| POST | `/v1/imports/:id/preview` | `imports:manage` | ✅ | ✅ | 404 | 404 | 404 |
| GET | `/v1/imports/:id/rejections` | `imports:manage` | ✅ | ✅ | 404 | 404 | 404 |
| GET | `/v1/imports/templates/:entity` | `imports:manage` | ✅ | ✅ | 404 | 404 | 404 |
| GET | `/v1/inbox` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/:id` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/:id/attachments` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/:id/avatar` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/:id/profile` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/:id/search` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/blocked` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| DELETE | `/v1/inbox/blocked/:id` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/inbox/counts` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/deleted` | `leads:delete` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/inbox/groups` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/groups/:id` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/inbox/groups/:id/read` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/inbox/labels` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/inbox/labels` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| DELETE | `/v1/inbox/labels/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PATCH | `/v1/inbox/labels/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/inbox/media-settings` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/inbox/new-chat` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/inbox/new-chat/check` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/inbox/quick-replies` | `conversations:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/inbox/quick-replies` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| DELETE | `/v1/inbox/quick-replies/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PATCH | `/v1/inbox/quick-replies/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/inbox/settings` | `settings:read` | ✅ | ✅ | 404 | 404 | 404 |
| PATCH | `/v1/inbox/settings` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/inbox/starred` | `conversations:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/integrations` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| DELETE | `/v1/integrations/:kind` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/integrations/:kind` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| PUT | `/v1/integrations/:kind` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/integrations/:kind/sync` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/integrations/:kind/sync` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/integrations/:kind/test` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/integrations/sync/properties/:id` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/integrations/sync/properties/:id` | `integrations:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/leads` | `leads:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| POST | `/v1/leads` | `leads:write` | ✅ | ✅ | 403 | 403 | ✅ |
| DELETE | `/v1/leads/:id` | `leads:delete` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/leads/:id` | `leads:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| PATCH | `/v1/leads/:id` | `leads:write` | ✅ | ✅ | 403 | 403 | ✅ |
| GET | `/v1/leads/:id/avatar` | `leads:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/leads/:id/bot/pause` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/leads/:id/bot/resume` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/leads/:id/close-suggestion/confirm` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/leads/:id/close-suggestion/dismiss` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/leads/:id/consents` | `leads:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/leads/:id/conversations` | `conversations:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| GET | `/v1/leads/:id/data-requests` | `leads:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/leads/:id/data-requests` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/leads/:id/export` | `leads:export` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/leads/:id/merge` | `leads:delete` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/leads/:id/merge/preview` | `leads:delete` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/leads/:id/merges` | `leads:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/leads/:id/notes` | `leads:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/leads/:id/notes` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/leads/:id/notes/:noteId` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/leads/:id/property-views` | `leads:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/leads/:id/property-views` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/leads/:id/property-views/:propertyId` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| PATCH | `/v1/leads/:id/status` | `leads:write` | ✅ | ✅ | 403 | 403 | ✅ |
| POST | `/v1/leads/:id/suppress` | `leads:delete` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/leads/:id/verify` | `leads:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/leads/board` | `leads:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/leads/export` | `leads:export_list` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/monitor/chat` | `monitor:view` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/monitor/chat/reset` | `monitor:view` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/monitor/process-logs` | `monitor:view` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/monitor/test-runs` | `monitor:view` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/monitor/tool-health` | `monitor:view` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/owners` | `owners:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| POST | `/v1/owners` | `owners:write` | ✅ | ✅ | 403 | 403 | ✅ |
| DELETE | `/v1/owners/:id` | `owners:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/owners/:id` | `owners:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| PATCH | `/v1/owners/:id` | `owners:write` | ✅ | ✅ | 403 | 403 | ✅ |
| GET | `/v1/owners/:id/availability` | `owners:read` | ✅ | ✅ | ✅ | 404 | 404 |
| PUT | `/v1/owners/:id/availability` | `owners:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/profile/availability` | `profile:read` | ✅ | ✅ | ✅ | 404 | 404 |
| PUT | `/v1/profile/availability` | `profile:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/profile/blocks` | `profile:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/profile/blocks/:blockId` | `profile:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/properties` | `properties:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| POST | `/v1/properties` | `properties:write` | ✅ | ✅ | 403 | 403 | ✅ |
| DELETE | `/v1/properties/:id` | `properties:delete` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/properties/:id` | `properties:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| PATCH | `/v1/properties/:id` | `properties:write` | ✅ | ✅ | 403 | 403 | ✅ |
| POST | `/v1/properties/:id/duplicate` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/properties/:id/owner-availability` | `owners:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| GET | `/v1/properties/:id/stats` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/properties/:id/views` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| PUT | `/v1/properties/:id/visit-schedule` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/properties/assistant-media-limit` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/properties/extract` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/properties/media` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/properties/media` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/properties/media/:id` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/properties/media/:id/preview` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/properties/media/:id/retry` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/properties/media/complete` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/properties/media/uploads` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/properties/media/uploads` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| HEAD | `/v1/properties/media/uploads` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| OPTIONS | `/v1/properties/media/uploads` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| PATCH | `/v1/properties/media/uploads` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/properties/media/uploads` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/properties/media/uploads/:uploadId` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/properties/media/uploads/:uploadId` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| HEAD | `/v1/properties/media/uploads/:uploadId` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| OPTIONS | `/v1/properties/media/uploads/:uploadId` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| PATCH | `/v1/properties/media/uploads/:uploadId` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/properties/media/uploads/:uploadId` | `properties:write` | ✅ | ✅ | 403 | 404 | 404 |
| GET | `/v1/team-reports/demand` | `dashboard:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/team-reports/preview` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/team-reports/settings` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PUT | `/v1/team-reports/settings` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/team/:id/availability` | `team:read` | ✅ | ✅ | ✅ | 404 | 404 |
| PUT | `/v1/team/:id/availability` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/team/:id/blocks` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| DELETE | `/v1/team/:id/blocks/:blockId` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/tenant` | `settings:read` | ✅ | ✅ | 404 | 404 | 404 |
| PATCH | `/v1/tenant` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/ai-alerts` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/ai-alerts/groups` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/ai-alerts/targets` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| DELETE | `/v1/tenant/ai-alerts/targets/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PATCH | `/v1/tenant/ai-alerts/targets/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/ai-alerts/targets/:id/test` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/bot-prompt/generate` | `assistant:configure` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot/confirm` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PUT | `/v1/tenant/copilot/confirm` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot/history` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot/history/lead/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot/history/thread` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot/images` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PUT | `/v1/tenant/copilot/images` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/copilot/members` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| DELETE | `/v1/tenant/copilot/members/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PATCH | `/v1/tenant/copilot/members/:id` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/copilot/members/:id/disconnect` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/copilot/members/:id/pairing-code` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot/photo-versions` | `properties:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/tenant/copilot/settings` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PUT | `/v1/tenant/copilot/settings` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot/voice` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PUT | `/v1/tenant/copilot/voice` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| DELETE | `/v1/tenant/copilot/voice/members/:id/pin` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PUT | `/v1/tenant/copilot/voice/members/:id/pin` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/copilot/voice/test` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/copilot/voice/tool-secret` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/tenant/copilot/web` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| PUT | `/v1/tenant/copilot/web` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| DELETE | `/v1/tenant/logo` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| POST | `/v1/tenant/logo` | `settings:manage` | ✅ | 403 | 404 | 404 | 404 |
| GET | `/v1/users` | `team:read` | ✅ | ✅ | ✅ | 404 | 404 |
| DELETE | `/v1/users/:id` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/users/:id` | `team:read` | ✅ | ✅ | ✅ | 404 | 404 |
| PATCH | `/v1/users/:id` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/users/:id/activate` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/users/:id/deactivate` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/users/:id/resend-invite` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/users/invite` | `team:manage` | ✅ | 403 | 403 | 404 | 404 |
| PATCH | `/v1/users/me` | `profile:write` | ✅ | ✅ | 403 | 404 | 404 |
| DELETE | `/v1/users/me/avatar` | `profile:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/users/me/avatar` | `profile:write` | ✅ | ✅ | 403 | 404 | 404 |
| POST | `/v1/users/me/legal-acceptance` | `profile:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/webhook-endpoints` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/webhook-endpoints` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| DELETE | `/v1/webhook-endpoints/:id` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/webhook-endpoints/:id` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| PATCH | `/v1/webhook-endpoints/:id` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/webhook-endpoints/:id/deliveries` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/webhook-endpoints/:id/deliveries/:deliveryId/retry` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/webhook-endpoints/:id/rotate-secret` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| POST | `/v1/webhook-endpoints/:id/test` | `api_keys:manage` | ✅ | 404 | 404 | 404 | 404 |
| GET | `/v1/whatsapp/channels` | `whatsapp:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/whatsapp/channels` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| DELETE | `/v1/whatsapp/channels/:id` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| PATCH | `/v1/whatsapp/channels/:id` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/channels/:id/connect` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/channels/:id/default` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/channels/:id/disconnect` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/whatsapp/channels/:id/status` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/whatsapp/channels/:id/templates` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| PUT | `/v1/whatsapp/channels/:id/templates` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/channels/:id/test` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/meta/connect` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/meta/discover` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/meta/embedded-signup` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/whatsapp/numbers` | `whatsapp:read` | ✅ | ✅ | ✅ | 404 | 404 |
| POST | `/v1/whatsapp/numbers` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| DELETE | `/v1/whatsapp/numbers/:id` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/whatsapp/numbers/:id` | `whatsapp:read` | ✅ | ✅ | ✅ | 404 | 404 |
| PATCH | `/v1/whatsapp/numbers/:id` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/numbers/:id/active-route` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/numbers/:id/connect` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| DELETE | `/v1/whatsapp/numbers/:id/routes/:routeId` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/whatsapp/numbers/:id/routes/:routeId/status` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/whatsapp/numbers/:id/routes/:routeId/templates` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/numbers/:id/routes/:routeId/templates/sync` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| POST | `/v1/whatsapp/numbers/:id/routes/:routeId/unlink` | `whatsapp:manage` | ✅ | 403 | 403 | 404 | 404 |
| GET | `/v1/whatsapp/overview` | `whatsapp:read` | ✅ | ✅ | ✅ | 404 | 404 |
| GET | `/v1/whoami` | `session:read` | ✅ | ✅ | ✅ | ✅ | ✅ |

### D. Rutas fuera de /v1 (autenticación propia)

| Prefijo | Acceso | Descripción |
|---|---|---|
| `/health` | public | Salud (sin versión) |
| `/media/`… | public | Archivos públicos por clave no adivinable (fotos, videos, logos) |
| `/auth/`… | auth | Better Auth y registro de inmobiliaria |
| `/public/`… | public | Catálogo público por inmobiliaria |
| `/seo/`… | public | Metadatos SEO del catálogo |
| `/webhooks/`… | webhook | Webhooks firmados (Stripe, WhatsApp) |
| `/internal/bot/`… | bot | Bot-gateway del servicio de IA (M2M) |
| `/internal/infra/`… | infra | Reporte de la vigilancia del servidor (M2M, solo red interna) |
| `/platform/`… | platform | Consola de plataforma (superadministración): `platform_admins` + 2FA; resto de actores → 404 |
| `/v1/openapi.json` | public | Documento OpenAPI de la API pública |

### E. Campos por actor (redacción en la API)

| Ámbito | Rol | Campo | Regla |
|---|---|---|---|
| todas las respuestas y eventos | Solo lectura | `phone` | `mask_phone` |
| todas las respuestas y eventos | Solo lectura | `phoneNumber` | `mask_phone` |
| todas las respuestas y eventos | Solo lectura | `email` | `mask_email` |
| todas las respuestas y eventos | Solo lectura | `channelHandle` | `null` |
| todas las respuestas y eventos | Solo lectura | `contactPhones` | `empty_list` |
| `leads` | Solo lectura | `ip` | `null` |
| `leads` | Solo lectura | `userAgent` | `null` |
| `dashboard` | Solo lectura | `avatarUrl` | `null` |
| `conversations` | Solo lectura | `avatarUrl` | `null` |
| `conversations` | Solo lectura | `picture` | `null` |
| `settings` | Asesor | `botPrompt` | `null` |
| `whatsapp` | Asesor | `webhookUrl` | `empty_string` |
| `whatsapp` | Asesor | `sharedWebhookUrl` | `null` |
| `whatsapp` | Asesor | `externalId` | `null` |
| `whatsapp` | Asesor | `lastError` | `null` |
| `whatsapp` | Asesor | `testContacts` | `empty_list` |
| `whatsapp` | Asesor | `refreshError` | `null` |
| `whatsapp` | Solo lectura | `webhookUrl` | `empty_string` |
| `whatsapp` | Solo lectura | `sharedWebhookUrl` | `null` |
| `whatsapp` | Solo lectura | `externalId` | `null` |
| `whatsapp` | Solo lectura | `lastError` | `null` |
| `whatsapp` | Solo lectura | `testContacts` | `empty_list` |
| `whatsapp` | Solo lectura | `refreshError` | `null` |

### F. Consola de plataforma (`/platform/*`, superadministración)

Rol de PLATAFORMA separado de los roles de inmobiliaria: tabla `platform_admins` (solo la CLI del servidor la escribe) + verificación en dos pasos obligatoria. Cualquier otro actor (sin sesión, Administrador/Asesor/Solo lectura de una inmobiliaria, API key) recibe el `404` genérico, idéntico al de una ruta inexistente. Superadministrador sin 2FA: `403 MFA_SETUP_REQUIRED`.

| Permiso | Descripción | Superadministrador de plataforma |
|---|---|:-:|
| `platform:session` | Sesión de plataforma | ✅ |
| `platform:requests:read` | Ver solicitudes de inmobiliarias | ✅ |
| `platform:requests:manage` | Gestionar solicitudes (estado, notas, aprobar y crear) | ✅ |
| `platform:tenants:read` | Ver inmobiliarias y sus conteos | ✅ |
| `platform:tenants:manage` | Suspender/reactivar inmobiliarias y su catálogo en el portal | ✅ |
| `platform:audit:read` | Ver la auditoría de acciones de plataforma | ✅ |
| `platform:moderation:read` | Ver las alertas de moderación (propiedades, fotos y videos) | ✅ |
| `platform:moderation:manage` | Marcar alertas como revisadas y ocultar o volver a mostrar contenido | ✅ |
| `platform:ai:read` | Ver los proveedores de IA, su saldo, sus modelos, la cadena de respaldo y el gasto | ✅ |
| `platform:ai:manage` | Poner o quitar claves de IA, elegir la cadena de respaldo y editar precios | ✅ |

| Método | Ruta | Permiso | Superadministrador | Usuarios de inmobiliaria | API key | Sin sesión |
|---|---|---|:-:|:-:|:-:|:-:|
| GET | `/platform/ai/alerts` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| PATCH | `/platform/ai/alerts` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| POST | `/platform/ai/alerts/targets` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| DELETE | `/platform/ai/alerts/targets/:id` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| PATCH | `/platform/ai/alerts/targets/:id` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| POST | `/platform/ai/alerts/targets/:id/test` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/ai/fx-rate` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| PUT | `/platform/ai/fx-rate` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/ai/image-routing` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| PUT | `/platform/ai/image-routing` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/ai/prices` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| PUT | `/platform/ai/prices` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/ai/providers` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| PATCH | `/platform/ai/providers/:provider` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/ai/providers/:provider/balance` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| POST | `/platform/ai/providers/:provider/check` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| DELETE | `/platform/ai/providers/:provider/key` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| PUT | `/platform/ai/providers/:provider/key` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/ai/providers/:provider/models` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| GET | `/platform/ai/routing` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| PUT | `/platform/ai/routing` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/ai/spend` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| GET | `/platform/audit-log` | `platform:audit:read` | ✅ | 404 | 404 | 404 |
| GET | `/platform/infra/alerts` | `platform:ai:read` | ✅ | 404 | 404 | 404 |
| PATCH | `/platform/infra/alerts` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| POST | `/platform/infra/alerts/test` | `platform:ai:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/me` | `platform:session` | ✅ | 404 | 404 | 404 |
| GET | `/platform/moderation/alerts/count` | `platform:moderation:read` | ✅ | 404 | 404 | 404 |
| GET | `/platform/moderation/media` | `platform:moderation:read` | ✅ | 404 | 404 | 404 |
| POST | `/platform/moderation/media/:id/decision` | `platform:moderation:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/moderation/media/:id/preview` | `platform:moderation:read` | ✅ | 404 | 404 | 404 |
| GET | `/platform/moderation/properties` | `platform:moderation:read` | ✅ | 404 | 404 | 404 |
| GET | `/platform/moderation/properties/:id` | `platform:moderation:read` | ✅ | 404 | 404 | 404 |
| POST | `/platform/moderation/properties/:id/decision` | `platform:moderation:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/overview` | `platform:session` | ✅ | 404 | 404 | 404 |
| GET | `/platform/partner-requests` | `platform:requests:read` | ✅ | 404 | 404 | 404 |
| GET | `/platform/partner-requests/:id` | `platform:requests:read` | ✅ | 404 | 404 | 404 |
| PATCH | `/platform/partner-requests/:id` | `platform:requests:manage` | ✅ | 404 | 404 | 404 |
| POST | `/platform/partner-requests/:id/approve` | `platform:requests:manage` | ✅ | 404 | 404 | 404 |
| GET | `/platform/tenants` | `platform:tenants:read` | ✅ | 404 | 404 | 404 |
| GET | `/platform/tenants/:id` | `platform:tenants:read` | ✅ | 404 | 404 | 404 |
| PATCH | `/platform/tenants/:id` | `platform:tenants:manage` | ✅ | 404 | 404 | 404 |
| POST | `/platform/tenants/:id/reactivate` | `platform:tenants:manage` | ✅ | 404 | 404 | 404 |
| POST | `/platform/tenants/:id/resend-invite` | `platform:tenants:manage` | ✅ | 404 | 404 | 404 |
| POST | `/platform/tenants/:id/suspend` | `platform:tenants:manage` | ✅ | 404 | 404 | 404 |

<!-- matriz:fin -->
