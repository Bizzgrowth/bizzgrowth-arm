# Canales de WhatsApp (Evolution y Meta) y bandeja de conversaciones

> **En corto:** líneas de WhatsApp por QR (Evolution) y por Meta Cloud API sin duplicar números, y la Bandeja de conversaciones (clientes, grupos, spam y copiloto).
> **Diagrama:** [flujo del Empleado IA](../diagramas/flujo-empleado-ia.md) · [secuencias](../diagramas/secuencias.md)

Complementa `INTEGRACIONES.md` (proveedores y pipeline) y `docs/seguridad/PERMISOS.md`.

## 2. Modelo de datos: número y vías

```mermaid
erDiagram
  tenants ||--o{ whatsapp_numbers : tiene
  whatsapp_numbers ||--o{ whatsapp_channels : "vías (1 por proveedor)"
  whatsapp_numbers |o--o| whatsapp_channels : "active_channel_id"
  leads ||--o{ conversations : tiene
  conversations ||--o{ messages : tiene
  whatsapp_channels |o--o{ messages : "channel_id (vía de entrada/salida)"
  users ||--o{ conversation_reads : "leído hasta"
  conversations ||--o{ conversation_reads : lecturas
```

- **`whatsapp_numbers`** (RLS `apply_tenant_rls`: lee cualquier rol, escribe admin): `phone_e164` (NULL mientras una vía QR nueva no se escanea), `name`, `is_default`, `active_channel_id` (FK a la vía, `ON DELETE SET NULL`), `route_prompt_at` (mostrar "¿qué vía usar?"), `test_mode` + `test_contacts text[]` (≤ 10 E.164), `warmup_until`, `last_error`, `switched_at/by`.
- **`whatsapp_channels`**: `number_id` (FK, `CASCADE`; obligatorio en WhatsApp), `templates_state jsonb` (plantillas de Meta), `quality_rating`.
- **`conversations`**: resumen para la bandeja mantenido por trigger al insertar un mensaje (`last_message_at/role/preview`, `last_inbound_at/provider/channel_id`), toma (`taken_by/at`) y anti-spam (`reopen_sent_at`). **`messages.channel_id`**: vía por la que entró o salió. **`conversation_reads`** `(user_id, conversation_id)`: lectura personal (RLS por `app.user_id`).
- `excluded_contacts.source = 'opt_out'`: "no me escriban más" (sin proactivos; no borra datos). `tenants.whatsapp_numbers_limit`: límite de bandejas (§11.2).

Restricciones: `UNIQUE (phone_e164) WHERE phone_e164 IS NOT NULL AND archived_at IS NULL` (un número vigente = una inmobiliaria); `UNIQUE (number_id, provider)` (una vía por proveedor y número); `UNIQUE (provider, external_id)` (una instancia/`phone_number_id` no se repite en ningún tenant); `UNIQUE (tenant_id) WHERE is_default`; trigger que obliga a que `active_channel_id` sea una vía de ESE número y tenant. Migraciones: `0300_canales_numeros`, `0301` (RLS/grants/triggers), `0302` (relleno, §5.6), `0303_bandeja_indices` (§6.2).

## 3. WhatsApp por QR (Evolution)

### 3.1 Instancia propia
Servicios `evolution` y `evolution-db` en `infra/docker/compose.yaml`, activados con `COMPOSE_PROFILES=evolution` (sin eso la vía QR se muestra "no configurada"; cómo activarlo: §12.3). Imagen pública `evoapicloud/evolution-api` (versión fijada en el compose). Redes aisladas (Evolution no ve la base, Redis, IA ni media), sin puertos publicados; las sesiones viven en volúmenes (si se pierden se re-escanea el QR). Límites y variables de Evolution (`AUTHENTICATION_API_KEY`, `WEBHOOK_GLOBAL_ENABLED=false`, `CONFIG_SESSION_PHONE_CLIENT=Bizzgrowth ARM`…): ver el compose.

`compose.yaml` fija `EVOLUTION_API_URL=http://evolution:8080` y `EVOLUTION_WEBHOOK_BASE_URL=http://api:4100`: **los webhooks viajan solo por la red interna** y Caddy responde 404 a `/api/webhooks/whatsapp/evolution*`. `scripts/vigilar.sh` revisa que `evolution` esté `healthy`. Variables globales: solo `EVOLUTION_API_KEY` y `EVOLUTION_DB_PASSWORD` (en producción, secretos: `docs/seguridad/SECRETOS.md`); lo demás es por inmobiliaria en la base.

### 3.2 Webhook firmado
Al crear la instancia la API genera un **token de instancia** aleatorio y lo guarda cifrado en las credenciales de la vía; la clave global solo crea/borra instancias y **nunca viaja en un webhook**. El webhook lleva `apikey: <token de instancia>` y `x-webhook-secret: <secreto por vía>`; la API exige las dos (comparación en tiempo constante, si falta una → 401). Las vías sin token se aceptan sin `apikey` y el panel las marca "Requiere reconectar" (Reconectar vuelve a fijar el webhook).

### 3.3 Flujo de conexión desde el panel

```mermaid
sequenceDiagram
  actor A as Admin
  participant W as Panel
  participant API
  participant E as Evolution
  A->>W: Agregar número → "Escanear QR"
  W->>API: POST /v1/whatsapp/numbers {via:'evolution'}
  API->>API: número provisional (phone NULL) + vía evolution
  API->>E: /instance/create (token, webhook interno)
  E-->>API: QR
  API-->>W: QR + estado connecting
  loop cada 5 s y por SSE whatsapp.status
    E-->>API: QRCODE_UPDATED (QR nuevo cada ~40 s)
    API-->>W: QR vigente
  end
  A->>E: escanea con el celular
  E-->>API: CONNECTION_UPDATE open + wuid
  API->>API: E.164 del wuid → ¿número existente? (§5.1)
  API-->>W: conectado · número · (si aplica) "¿qué vía usar?"
```

Estados: **Esperando escaneo**, **Conectado**, **Desconectado** (Reconectar: misma instancia, QR nuevo), **Error** (motivo en español), **Requiere reconectar**. También hay código de emparejamiento (`pairingPhone`). Tres acciones distintas: **Desvincular** = `logout` (la vía y el historial quedan; se puede reconectar el MISMO número); **Borrar vía** = `logout` + `instance/delete` (los mensajes pierden solo la marca de vía); **Borrar bandeja**: con historial se ARCHIVA (§11.2).

Protecciones del pipeline: **historial viejo** (al vincular se ignoran entrantes anteriores a `connected_at − 2 min`, solo Evolution); **modo prueba** (`test_mode`: el asistente solo responde a `test_contacts`, los demás mensajes se guardan; botón "Activar para todos los clientes"; los números nuevos nacen apagado, `NEW_NUMBERS_START_IN_TEST_MODE` en `numbers/shared.ts`); **calentamiento** (`warmup_until = connected_at + 7 días` en vías Evolution nuevas: sin proactivos, §7).

## 4. Meta Cloud API "lista para pegar"

### 4.2 Flujo B (lo que hace la API sola)
1. `POST /v1/whatsapp/meta/discover {accessToken}` → `debug_token` (token de app `META_APP_ID|META_APP_SECRET`) da las WABA accesibles y `GET /{waba}/phone_numbers` los números. Sin `META_APP_ID` el formulario pide `phone_number_id` y WABA. **El token no se guarda en este paso.**
2. El admin elige el número → **comprobación de duplicado** (§5.1) antes de conectar.
3. `connect`: verifica (`GET /{phone_number_id}`), registra el número si Meta lo informa sin registrar (`POST /{phone_number_id}/register` con el PIN de dos pasos, que no se guarda) y suscribe la app a la WABA con **URL propia**: `POST /{waba}/subscribed_apps` con `override_callback_uri = /webhooks/whatsapp/meta/:channelId` y `verify_token` del canal. El usuario no toca el panel de webhooks de Meta.
4. Respaldo: URL compartida `/webhooks/whatsapp/meta` (GET con `META_WEBHOOK_VERIFY_TOKEN`, POST firmado con `META_APP_SECRET`) enrutada por `metadata.phone_number_id`.
5. Campos suscritos: `messages`, `message_template_status_update`, `phone_number_quality_update`.

### 4.3 Plantillas con estado visible
- Especificación (categoría, cuerpo `{{n}}`, botones) en `integrations/whatsapp/template-specs.ts`: las 8 de avisos (`cita_agendada`, `cita_visita_propietario`, `cita_cancelada`, `escalacion_humano`, `escalacion_propiedad`, `consulta_disponibilidad`, `recordatorio_24h`, `recordatorio_1h`), `retomar_conversacion` (reapertura por un asesor fuera de 24 h, §6.4) y `seguimiento_cliente`.
- **`seguimiento_cliente`** es **MARKETING**, con saludo, empleado e inmobiliaria y 2 QUICK_REPLY «Sí, cuéntame» / «Ya no busco» (= baja `opt_out`). Solo se usa fuera de 24 h si está `approved` en `templates_state` de esa vía (`RECORDATORIOS-MATRIZ.md`).
- Panel → vía de Meta → **Plantillas**: nombre, categoría, idioma, estado (Aprobada / En revisión / Rechazada con motivo / Pausada / Falta) y última comprobación. "Crear las que faltan" (`POST /{waba}/message_templates`) y "Actualizar" (`GET`); el webhook `message_template_status_update` también refresca `templates_state`.
- Sin plantilla aprobada el aviso usa el texto equivalente solo si la ventana está abierta; si no, queda `failed` con motivo visible. Idioma por vía: `credentials.templateLanguage` (por defecto `es`).

### 4.5 Variables: globales vs. por inmobiliaria
Globales (`apps/api/.env`): `META_APP_ID` (descubrimiento por token y Embedded Signup), `META_APP_SECRET` (firma del webhook, si se usa la app de la plataforma), `META_WA_CONFIG_ID` (solo Embedded Signup), `META_WEBHOOK_VERIFY_TOKEN` (solo URL compartida; también Instagram/Messenger). Por vía, cifrado en `credentials_encrypted`: `phoneNumberId`, `wabaId`, `accessToken`, `appSecret?`, `templateLanguage` (los rellena el descubrimiento).

Embedded Signup: el botón **"Conectar con Facebook"** aparece solo con `META_APP_ID` y `META_WA_CONFIG_ID`. El código de retorno se canjea en `POST /v1/whatsapp/meta/embedded-signup {code, wabaId, phoneNumberId}` y termina en el mismo `connect`. Requiere permitir el SDK en la CSP (§12.3).

## 5. Mismo número por las dos vías, sin duplicar

### 5.1 Detección y elección

```mermaid
flowchart TD
  S[Vía nueva conoce su número E.164] --> T{¿Existe en OTRA inmobiliaria?}
  T -- sí --> X[Rechazo genérico: 'Este número ya está conectado en otra cuenta'.<br/>QR: logout + borrar instancia. Meta: no se guarda nada.]
  T -- no --> M{¿Existe en ESTA inmobiliaria?}
  M -- no --> N[El número provisional toma el E.164.<br/>Vía activa = la nueva]
  M -- sí, misma vía/proveedor --> R[Reconexión: misma fila, nada nuevo]
  M -- sí, otro proveedor --> J[La vía se une al número existente<br/>se borra el número provisional]
  J --> C{¿Hay vía activa conectada?}
  C -- no --> A[La nueva queda activa]
  C -- sí --> P[La nueva queda EN ESPERA y el número muestra<br/>'Este número ya está conectado por X. ¿Cuál usar para enviar?']
```

- **Meta** conoce el número antes de conectar (aviso y elección antes de guardar); **QR** solo tras escanear. No elegir no rompe nada: sigue la vía activa.
- **Elegir vía activa** (`POST /v1/whatsapp/numbers/:id/active-route {channelId, disconnectOther?}`): transacción con `SELECT … FOR UPDATE`, cambia `active_channel_id`, `switched_at/by`, auditoría `whatsapp_number.route_switched` y evento SSE `whatsapp.number`.
- **Coexistencia:** si el número pasa a Cloud API **sin** coexistencia, WhatsApp cierra la sesión del celular y la vía QR queda "Desconectada". Con coexistencia (Embedded Signup) ambas pueden seguir conectadas; la de espera solo recibe.

### 5.2 Qué NO cambia al cambiar de vía
Lead, conversaciones, mensajes, memoria del asistente, citas, escalaciones, consentimientos y asignaciones: solo cambia por dónde salen los mensajes. El historial muestra "vía QR / vía API" (de `messages.channel_id`) solo si el número tiene dos vías.

### 5.3 Mensajes en vuelo
- Respuesta del asistente ya programada: resuelve la vía **al enviar** (`resolveChannel` → `active_channel_id`). Envío HTTP ya en curso: termina por la anterior y se registra una vez (sus estados de entrega se aceptan aunque la vía esté en espera). `pending_messages` se resuelven por el número.
- Pasar a Meta con la ventana abierta solo por QR: Meta solo cuenta entrantes por Cloud API (`last_inbound_provider`); si rechaza por ventana el mensaje queda `failed` con "Necesita plantilla" y el asesor envía `retomar_conversacion` (§6.4).
- Respuesta manual: usa la vía activa del número por el que escribió el cliente (último `messages.channel_id` entrante).

### 5.4 Deduplicación de entrantes
1. Por vía: `inbound_dedup(provider, channelId:messageId)`.
2. **Por número**, si tiene ≥ 2 vías conectadas o el mensaje no trae id: huella `sha256(numberId | remitente | timestamp s | tipo | texto normalizado | mime)` en `inbound_dedup(provider='wa-number')`, bajo `pg_advisory_xact_lock` y con `timestamp ± 1 s`; el segundo se registra en el monitor como `duplicate_route`.
3. Los entrantes de la vía en espera **se procesan**; las **respuestas** salen siempre por la activa.
4. `fromMe` de Evolution (eco de lo enviado por Meta en coexistencia) se ignora, salvo los comandos `#ia` (§24).

**Identidades `@lid`:** si Evolution trae el número real (`remoteJidAlt`/`senderPn`) se guarda el real. Los leads `+lid…` no son alcanzables por Meta: la bandeja los marca "Solo por QR" y sugiere la **fusión manual** (nunca automática).

### 5.6 Relleno de lo existente (0302, idempotente)
Por cada vía de WhatsApp: normaliza `phone_number` a E.164 y agrupa por `(tenant, E.164)` en un `whatsapp_numbers` (activa = conectada > predeterminada > más reciente; `is_default` pasa al número; `test_mode = false`). Si un E.164 ya está en otro tenant, el segundo queda con `phone_e164 NULL` y `last_error` "Número repetido en otra cuenta". Rellena el resumen de conversaciones por lotes de tenant; con base grande, córrelo antes a mano (`ESCALA.md` §6).

## 6. Bandeja de conversaciones

### 6.1 API (`modules/inbox/**`)
| Ruta | Permiso | Qué hace |
|---|---|---|
| `GET /v1/inbox` | `conversations:read` | Lista por cursor (`last_message_at`, `id`). Filtros: `channel`, `numberId`, `bot`, `unread`, `escalated`, `mine`, `status`, `q`. |
| `GET /v1/inbox/counts` | `conversations:read` | Sin leer · Mías · Escaladas · En pausa (tope 99, respeta canal/número elegidos). |
| `POST /v1/conversations/:id/read` | `conversations:read` | Marca leído (estado personal). |
| `POST /v1/conversations/:id/take` | `conversations:write` | `taken_by = yo`, pausa el asistente (`reason='taken'`). Si otro la tiene: 409 salvo `force` (admin). |
| `POST /v1/conversations/:id/release` | `conversations:write` | Suelta y reanuda el asistente. |
| `POST /v1/conversations/:id/messages` | `conversations:write` | Respuesta humana; valida la ventana (§6.4): 409 `WINDOW_CLOSED`. |
| `POST /v1/conversations/:id/template` | `conversations:write` | Envía `retomar_conversacion` (una vez hasta que el cliente responda). |

El elemento de la lista trae conversación, lead (contacto redactado por rol), canal, asignado, último mensaje, `unread`, `botPaused` y motivo, `escalated`, `takenBy`, ventana (`open|closing|closed`, `closesAt`) y vía. Una fila por contacto (§21). **"Mías"** = tomadas por mí o leads asignados a mí. Tomar o soltar una ajena: solo admin (`force`); el asesor que no la tomó igual puede responder (la UI muestra "La atiende X"). La pausa `taken` no se reanuda sola ni al cerrar la escalación.

### 6.2 Rendimiento
Índices (0303): `conversations (tenant_id, last_message_at DESC NULLS LAST, id DESC) WHERE status <> 'closed'`, `(tenant_id, taken_by, last_message_at DESC) WHERE taken_by IS NOT NULL` y `(tenant_id, last_message_at DESC) WHERE bot_paused AND status <> 'closed'`. "Sin leer" = `last_inbound_at > coalesce(r.last_read_at, '-infinity')`. Meta de `ESCALA.md`: < 100 ms por página con 1M leads / 3M mensajes (`scripts/carga/`).

### 6.3 Pantalla (`/bandeja`; la conversación abierta va en `?c=`)
≥ 1280 px: lista (360 px) · chat · ficha del lead (320 px, plegable); 768–1279 px: lista · chat con la ficha como panel lateral; < 768 px: lista a pantalla completa, el chat abre con "Volver" y la ficha como hoja inferior. La cabecera enlaza a `/leads/$id` y ofrece **Tomar conversación** / **Devolver al asistente** y el estado de la ventana. El compositor solo existe con `conversations:write`. Tiempo real con `useEventBus`: `message.created`, `conversation.updated` y `whatsapp.number`.

### 6.4 Ventana de 24 h y respuesta humana
| Vía activa | Dentro de 24 h desde el último mensaje del cliente | Fuera de 24 h |
|---|---|---|
| Meta Cloud API | Texto libre. | Solo `retomar_conversacion` (aprobada); luego nada hasta que el cliente responda. |
| Evolution (QR) | Texto libre. | **Un** mensaje de reapertura y luego nada hasta que responda. |
| Instagram / Messenger | `channel-window.ts`: RESPONSE / HUMAN_AGENT 7 días / cerrada. | Idem. |

`reopen_sent_at` registra la reapertura y se limpia cuando entra un mensaje del cliente. La regla vive en `messaging/conversation-window.ts` (la usan la API, antes de guardar, y el worker, antes de enviar); la vía, en `messaging/conversation-route.ts`; el envío, en `messaging/manual-reply.ts`. La reapertura humana pasa por el anti-spam (§7: excluido/`opt_out`, calentamiento, calidad roja, tope de 2 proactivos en 24 h; el horario laboral no aplica a una persona).

### 6.5 Permisos y paridad
admin: todas las conversaciones y todo, incluido tomar una ajena (`force`). agent: todas; responder, tomar/soltar, pausar/reanudar, marcar leído. read_only: todas con el contacto redactado como en leads; solo leer y marcar leído. API key: nada (la bandeja no está en `PUBLIC_API_OPERATIONS`).

Variante «solo las asignadas» (`INBOX_AGENT_SCOPE = 'all' | 'assigned'` en `inbox/visibility.ts`, por defecto `all`, no es ajuste por inmobiliaria): con `assigned` el asesor ve solo leads asignados a él o sin asignar, **en la bandeja y en leads**; lo ajeno responde el 404 genérico. Toda ruta se declara en `route-policies.ts`.

## 7. Anti-spam del canal

- **Solo transaccional** (`messaging/proactive-guard.ts`, único punto que llaman `notifier` y la reapertura): proactivos permitidos = avisos y recordatorios de cita, reapertura del asesor y seguimiento (si la automatización está activa). **No existe envío masivo, difusión ni campañas.**
- **Tope por contacto:** máx. 2 proactivos cada 24 h (las respuestas no cuentan; `notification_logs` + `reopen_sent_at`).
- **Primer contacto:** solo a quien dio su autorización (`consent_records`); nunca a contactos sin mensaje previo por QR.
- **Seguimiento automático** (`followup`, apagado por defecto): máx. 2 por silencio (24 h y 72 h); nunca tras "no", exclusión u `opt_out`.
- **Horario:** solo dentro de `settings.working_hours` (fuera: se posponen).
- **"No me escriban"** ("no me escriban más", "STOP", "baja") → `excluded_contacts.source='opt_out'`: sin proactivos, las respuestas siguen.
- **Ritmo por número (Evolution):** ≥ 4 s ± aleatorio entre envíos a contactos distintos, "escribiendo…", máx. 20 salientes/min, máx. 6 fotos por bloque; **calentamiento** de 7 días sin proactivos (`warmup_until`).
- **Calidad (Meta):** `quality_rating` visible; `phone_number_quality_update` (`FLAGGED → RED`, `UNFLAGGED → GREEN`) avisa a admins y pone proactivos en pausa con rojo.

**Riesgo de Evolution:** usa la API **no oficial** de WhatsApp Web (Baileys); WhatsApp puede **bloquear el número** sin aviso (mensajes a quien no escribió primero, muchos contactos nuevos, mensajes idénticos, reportes). Mitigación: número **dedicado** con WhatsApp Business, solo chats iniciados por el cliente, modo prueba y calentamiento, y la vía de Meta lista para pasar en un clic (§5). Evolution para arrancar y la demo; Meta Cloud API para operación estable.

## 9. Riesgos conocidos

Bloqueo del número QR (§7; plan B = Meta). Detalles de la API de Meta sin probar con cuenta real (override por WABA, `debug_token`, `register`, coexistencia): hay fixtures en las pruebas. Meta puede reclasificar `retomar_conversacion` a Marketing (otro costo). Evolution guarda mensajes en su base (necesario para bajar multimedia): volumen propio y límite de RAM.

## 11. Bandejas de WhatsApp: datos y API de canales

Conectar, desvincular y borrar son acciones distintas; la bandeja corresponde al número conectado. API completa en `API.md`; proveedores en `INTEGRACIONES.md`.

### 11.2 Reglas de implementación
1. **Unicidad:** único entre los vigentes de la plataforma (índice parcial `archived_at IS NULL`) y por inmobiliaria incluidos archivados: una bandeja archivada no bloquea el número a otra y, en la misma, reconectarlo la desarchiva (mismo id e historial).
2. **Borrar con historial = archivar** (la bandeja tuvo número o alguna vía conectada). Al archivar, las vías se retiran (sin credenciales, webhook ni `external_id`) pero sus filas quedan.
3. **Límite:** `tenants.whatsapp_numbers_limit` (1–50, por defecto 1) cuenta las bandejas vigentes, incluidas provisionales; `POST /numbers` reutiliza la provisional vacía. Error 402 `PLAN_LIMIT` sin planes ni precios; la plataforma no puede bajarlo por debajo de lo usado; trigger en la base como defensa.
4. **Token de instancia:** se pasa en `/instance/create`. Si la instancia existía sin token, Evolution no deja cambiarlo: el webhook lleva el token nuevo y las operaciones siguen con la clave global.
5. **Desvincular Meta/Twilio:** no hay "cerrar sesión": la vía queda `disconnected` y sus webhooks se ignoran (200). No se desuscribe la app de la WABA (afectaría a otros números).
6. **Borrar una vía** borra su fila (los mensajes pierden la marca, `SET NULL`). Si una vía nueva se UNE a una bandeja que ya tenía una de ese proveedor, la anterior se reemplaza y sus mensajes, conversaciones y reintentos pasan a la nueva.
7. **Lectura para todos los roles:** `whatsapp:read` es solo lectura, la RLS de `whatsapp_channels` es `members` y la API redacta lo técnico (`FIELD_POLICY.whatsapp`) para asesor y solo lectura.
8. `conversations.last_inbound_channel_id`: la respuesta manual sabe por qué número escribió el cliente sin recorrer mensajes.

## 12. Web de canales e infraestructura de Evolution

### 12.1 Configuración › Canales › WhatsApp (`apps/web/src/features/channels/whatsapp/`)
`whatsapp-section.tsx` (límite usado/permitido, "Conectar por QR" / "Conectar con la API de Meta", lista y archivadas; SSE `whatsapp.status` + `whatsapp.number`, sondeo de 5 s mientras una vía vincula), `number-card.tsx` ("¿Qué vía usar para enviar?"), `route-row.tsx` (estado, "Envía"/"En espera", calidad, plantillas, menú Desvincular · Borrar vía), `qr-connect-dialog.tsx`, `meta-connect-dialog.tsx` ("pega el token": `meta/discover` → PIN si `needsRegistration` → `meta/connect`), `embedded-signup.ts` (solo con `overview.meta.embeddedSignup`), `meta-templates-dialog.tsx`. Mocks MSW: `mocks/handlers/whatsapp-numbers.ts`, `whatsapp-qr.ts`.

Reglas: Twilio no se ofrece para conectar (una vía existente se muestra con sus plantillas, Desvincular y Borrar vía). "Conectar por QR" se deshabilita al llegar al límite salvo que haya una bandeja provisional vacía; el 402 muestra el mismo texto. Reactivar una archivada = conectar por QR esa bandeja (requiere cupo). La pestaña exige `settings:read`; el asesor ve bandejas, número, estado y vías sin acciones. Los DELETE llevan cuerpo (`confirmDeleteSchema`, `contracts/src/route-io/whatsapp-numbers.ts`).

### 12.2 Evolution propio en producción
Ver §3.1. `scripts/setup-env.mjs` genera la clave y la contraseña del Evolution de desarrollo. `${VAR:?…}` no sirve en servicios con perfil: Evolution valida su clave en el `entrypoint` y la base no se inicializa sin contraseña.

### 12.3 Activar Evolution en tu servidor
En `infra/docker/.env`: `COMPOSE_PROFILES=evolution`, `EVOLUTION_API_KEY` (`openssl rand -hex 32`) y `EVOLUTION_DB_PASSWORD` (`openssl rand -hex 24`); en producción las dos últimas pasan a secretos con `scripts/secretos-a-docker.sh`. En `apps/api/.env` **quita** `EVOLUTION_API_URL`, `EVOLUTION_API_KEY` y `EVOLUTION_WEBHOOK_BASE_URL` (el compose las fija).

Con `C="-f infra/docker/compose.yaml"`: `docker compose $C config -q`; respaldo (`docker compose $C exec respaldos respaldos ahora`); `docker compose $C up -d --build`; verifica `docker compose $C ps evolution evolution-db` (ambos `healthy`), que `https://<dominio>/api/webhooks/whatsapp/evolution/x` dé `404`, que `GET /api/v1/whatsapp/overview` (admin) diga `evolution.configured: true` y `scripts/vigilar.sh`. En el panel, "Reconectar" cada vía que diga **Requiere reconectar**. **Vuelta atrás:** vacía `COMPOSE_PROFILES` y `EVOLUTION_API_KEY`, `docker compose $C up -d api` y `docker compose $C --profile evolution stop evolution evolution-db` (los volúmenes conservan las sesiones).

**Embedded Signup:** además de `META_APP_ID` y `META_WA_CONFIG_ID`, en `infra/docker/.env`: `CSP_SCRIPT_SRC_EXTRA=https://connect.facebook.net`, `CSP_FRAME_SRC=https://www.facebook.com https://web.facebook.com` y `CSP_CONNECT_SRC_EXTRA=https://www.facebook.com https://graph.facebook.com` (y recrear `web`).

## 13. Piezas de la Bandeja

Rutas y errores en `API.md`. API: `apps/api/src/modules/inbox/**` (`route-policies.ts`, `route-io/inbox.ts`); ventana: `messaging/conversation-window.ts`; vía: `messaging/conversation-route.ts`; anti-spam: `messaging/proactive-guard.ts`; envío: `messaging/manual-reply.ts`. Web: `apps/web/src/features/inbox/**`.

## 14. Bandeja como WhatsApp Web: chat nuevo, perfil y bloqueo

Se puede escribir a un número al que no se le ha escrito: el CRM comprueba si tiene WhatsApp, el chat nace con el Empleado IA APAGADO y no se crean registros de números que no existen. Desde la ficha se ven multimedia, documentos y enlaces, y se puede eliminar o bloquear el chat.

### 14.1 Matriz de capacidades por canal y vía
| Capacidad | QR (Evolution) | Cloud API (Meta) | Instagram / Messenger |
|---|---|---|---|
| Chat nuevo | Sí, texto libre con anti-spam (§14.3) | Solo con plantilla aprobada (`retomar_conversacion`) | **No** (solo se responde a quien escribió) |
| Comprobar WhatsApp ANTES | `POST /chat/whatsappNumbers/{instance}` | **No existe**: un número sin WhatsApp responde **131026** al enviar → no se crea nada (§14.2) | — |
| Perfil del contacto | `POST /chat/fetchProfile/{instance}` (nombre, estado, foto, `isBusiness`) | Solo el nombre | Nombre y `@usuario` |
| Bloquear / desbloquear | `POST /chat/updateBlockStatus/{instance}` | `POST`/`DELETE /{phone_number_id}/block_users` (solo a quien escribió en 24 h; si no, queda solo en el CRM) | Solo en el CRM |
| «Escribiendo…» del cliente | `PRESENCE_UPDATE` (§15.3) | No existe | No |

Fijar, archivar, no leído, etiquetas, eliminar chat, búsqueda, borrador y respuestas rápidas son del CRM, iguales en todas las vías. Una línea con dos vías es **un solo chat**: el chat nuevo sale por la **vía activa**.

### 14.2 Chat nuevo (sin registros falsos)

```mermaid
sequenceDiagram
  actor A as Asesor
  participant W as Bandeja
  participant API
  participant P as Proveedor
  A->>W: Nuevo chat → número (CO por defecto) o lead → línea
  W->>API: POST /v1/inbox/new-chat/check (no guarda nada)
  API->>API: línea activa · bloqueado · excluido · chat existente (teléfono e identidad)
  API->>P: QR: /chat/whatsappNumbers · Meta: no hay → unverifiable
  API-->>W: ready | no_whatsapp | existing | unverifiable | blocked | excluded | no_line | check_failed
  A->>W: mensaje + "tengo su autorización" (Ley 1581)
  W->>API: POST /v1/inbox/new-chat
  API->>API: vuelve a comprobar TODO (no confía en el cliente) + anti-spam
  alt Meta
    API->>P: plantilla ANTES de guardar (131026 o error → 409/502, nada creado)
  end
  API->>API: lead (origen advisor, asignado, consentimiento manual_entry) + conversación (opened_by, tomada, bot_paused 'human_started') + mensaje
  API-->>W: 201 { conversationId, item } → se abre el chat
```

- **Sin duplicados:** si hay lead con ese número (teléfono o identidad/alias: `findLeadByIdentity`) se reutiliza; si además tiene chat vigente, la comprobación responde `existing` y la UI abre ESE chat (crear responde 409 con su `conversationId`).
- **Meta, 131026 tardío** (webhook de estado): el lead que nació con ese chat (origen `advisor`, una conversación, sin citas, el cliente nunca escribió) se borra con su conversación; si ya existía, el mensaje queda `failed` con una nota. Auditoría `conversation.start_reverted` / `message.undeliverable`.
- Empleado IA apagado en ese chat (el interruptor de la cabecera unifica tomar y devolver). Comprobar y crear exigen `conversations:write`. Código: `modules/inbox/new-chat.ts`, `new-chat-check.ts`, `new-chat-rollback.ts`.

### 14.3 Anti-spam editable (Configuración › Bandeja)
`inbox_settings` (sin fila = por defecto): `newChatsPerDay` 20 (chats nuevos por línea QR en 24 h), `unansweredMax` 2 (mensajes de un asesor en un chat nuevo antes de que el cliente responda, QR) y `proactiveMaxPer24h` 2 (tope de §7). Errores 409 `PROACTIVE_LIMIT` con `reason` `daily_new_chats` · `unanswered` · `blocked` · `opt_out` · …

### 14.4 Perfil del contacto
`GET /v1/inbox/:id/profile`: lo que da la vía (§14.1) + estado de bloqueo, conteos y citas; la foto la descarga la API (§17). Si Evolution no responde en 6 s se muestra lo del CRM (`source: 'crm'`). Pestañas `GET /v1/inbox/:id/attachments?kind=media|documents|links` y búsqueda `GET /v1/inbox/:id/search?q=`. Solo lectura: teléfono, `@usuario` y correo enmascarados y el texto con teléfonos/correos redactado.

### 14.5 Bloqueo
`contact_blocks` (tenant, canal, id del contacto, lead, línea, `provider_synced`, motivo, quién). Los mensajes de un bloqueado **se descartan** (no se guardan ni llegan a la IA; queda la traza `spam_check · blocked` del monitor): minimización de datos (Ley 1581). Nadie del equipo puede escribirle (409 `blocked`) hasta desbloquear, lo que también quita el bloqueo del proveedor si se aplicó. Lista: cápsula «Bloqueados», `GET /v1/inbox/blocked?numberId=` y Configuración › Canales › (línea) › «Contactos bloqueados». Distinto de Contactos excluidos.

### 14.6 Eliminar chat, archivar, fijar, no leído, etiquetas
- **Eliminar chat = borrado lógico** (`deleted_at/by`, se cierra): desaparece de la bandeja de todos, queda auditado (`conversation.deleted`) y un admin lo recupera (Configuración › Bandeja › Chats eliminados; `POST /v1/conversations/:id/restore`, `leads:delete`). **No borra datos personales**: el borrado real es la supresión por solicitud del titular (Ley 1581, `data-rights`). Si el cliente vuelve a escribir, empieza una conversación nueva. **«Vaciar chat» no existe**: borrar mensajes sueltos rompe la evidencia.
- **Fijar (máx. 3), archivar y no leído son personales** (`conversation_reads`); los fijados llegan aparte (`InboxPage.pinned`). Un archivado vuelve solo si el cliente escribe. **Etiquetas** con color (8 tonos), únicas por nombre; las crea el admin y filtran la bandeja (`labelId`).
- Código: `modules/inbox/delete-chat.ts`, `blocks.ts`.

### 14.7 Web (diseño como WhatsApp Web)
Divisores arrastrables (`pane-splitter.tsx`), cápsulas de filtros (`chip-scroller.tsx`), respuestas rápidas con «/» (`{cliente}`, `{asesor}`, `{inmobiliaria}`), borrador por chat, sonido de mensajes nuevos por usuario y «(N)» en la pestaña (`InboxAlerts`).

### 14.8 Rutas (permisos en `route-policies.ts`, E/S en `route-io/inbox-chat.ts`)
`conversations:write`: `POST /v1/inbox/new-chat/check`, `POST /v1/inbox/new-chat`, `DELETE /v1/inbox/blocked/:id`, `POST|DELETE /v1/conversations/:id/block`, `PUT …/labels`, `DELETE /v1/conversations/:id`, `GET /v1/inbox/quick-replies`. `conversations:read`: `GET /v1/inbox/:id/profile|attachments|search`, `GET /v1/inbox/blocked|labels`, `POST /v1/conversations/:id/pin|archive|unread` (personal). `settings:manage`: etiquetas, respuestas rápidas y `PATCH /v1/inbox/settings`. `leads:delete`: `GET /v1/inbox/deleted`, `POST /v1/conversations/:id/restore`. Ninguna entra en la API pública.

## 14. Bandeja como WhatsApp: multimedia, notas de voz y acciones por vía

En el chat se ve y reproduce todo lo enviado (documentos, imágenes incluidos formatos de iPhone, videos, audios 0,25–2×), se envían audios y adjuntos, se graba como WhatsApp, se elimina para mí y para todos y se destaca. Todo es **por canal y por vía**: lo que la vía no permite se ve deshabilitado con su explicación; con dos vías manda la ACTIVA.

### 14.1 Matriz de capacidades (fuente única `packages/contracts/src/messaging-capabilities.ts`)
| Función | Evolution (QR) | Meta Cloud API | Twilio | Instagram | Messenger |
|---|---|---|---|---|---|
| Recibir foto, video, audio, nota de voz, documento, sticker | Sí | Sí | Sí | Sí | Sí |
| Enviar foto | ≤ 16 MB | JPEG/PNG ≤ 5 MB | ≤ 5 MB | PNG/JPEG ≤ 8 MB | ≤ 25 MB |
| Enviar video | ≤ 50 MB | MP4/3GP ≤ 16 MB | ≤ 16 MB | ≤ 25 MB | ≤ 25 MB |
| Enviar documento | ≤ 50 MB | ≤ 100 MB | ≤ 16 MB | solo PDF ≤ 25 MB | ≤ 25 MB |
| Nota de voz real | `ptt` | OGG/Opus + `audio.voice` | OGG/Opus | como audio | como audio |
| Citar / reaccionar | Sí | Sí | No | Sí | Sí |
| Editar (15 min) / eliminar para todos (48 h) | Sí | No | No | No | No |
| Marcar leído (✓✓ azul) | Sí | Sí | No | No | `mark_seen` |

La API rechaza ANTES de tocar nada lo que la vía no permite: **422 `UNSUPPORTED_BY_PROVIDER`**; fuera de plazo **409 `OUTSIDE_EDIT_WINDOW`**; sin id del canal todavía **409 `NOT_DELIVERED`**; el canal lo rechaza **502 `PROVIDER_ERROR`**. Un mensaje que salió por OTRA vía del mismo número no se edita ni borra desde la activa.

### 14.2 Datos (migraciones 0335 + 0336)
`messages`: `kind`, `media` (JSONB: original privado, MIME, tamaño, dimensiones, duración, URLs derivadas, pie, transcripción, `status`), `details`, `reply_to_id`, `reactions`, `forwarded`, `edited_at`, `deleted_at/by` (para todos: el contenido queda para el admin), `hidden_at/by` («para mí»). `message_stars` (estrella personal, RLS por `app.user_id`); `message_revisions` (texto anterior, inmutable, §15). Contrato `MessageMedia` en `contracts/src/message-media.ts`.

### 14.3 Rutas (permisos en `route-policies.ts`, contrato `contracts/src/inbox-messages.ts`)
`conversations:read`: `GET /v1/inbox/settings`, `GET /v1/inbox/starred`, `GET …/revisions`, `GET …/messages/:messageId/link-preview`, `PUT …/messages/:messageId/star`. `conversations:write`: `POST /v1/conversations/:id/attachments` (multipart `file`, `caption`, `voice`, `replyToId`, `durationMs`), `POST …/messages` (+ `replyToId`), `PATCH …/messages/:messageId` (editar; autor o admin), `DELETE …/messages/:messageId?for=me|everyone`, `PUT …/reaction`, `POST …/forward` (máx. 5 chats). `conversations:moderate` (admin): `POST …/messages/:messageId/restore`. `POST …/read` también manda el ✓✓ azul por la vía. Tiempo real: `message.updated` (`media|status|edited|deleted|reaction|hidden|restored`).

### 14.4 Envío y recepción
- **Adjuntos:** tipo real por la firma (una «foto» que no lo es va como documento; SVG siempre documento); límite = el menor entre la vía y `settings.inbox.max_attachment_mb`; ventana y anti-spam como el texto (`assertCanReply`). Se guardan privados en `<tenant>/whatsapp/out/`. El worker espera a que el servicio `media` prepare lo que la vía exige (OGG/Opus, JPEG de una HEIC, MP4 de un MOV). Evolution recibe base64, Meta sube por id; Twilio, Instagram y Messenger solo enlace (URL **firmada** de 6 h).
- **Recepción:** cada tipo guarda su `media`, ubicación, vCard y cita. Reacciones, borrados y ediciones NO son mensajes nuevos ni pasan por la IA: actualizan el mensaje (`inbox-messages/updates.ts`).
- **Vista previa de enlaces:** una vez por mensaje, con SSRF estricto (`inbox-messages/safe-fetch.ts`: https y 443, solo IP públicas, ≤ 3 redirecciones, 512 KB, 5 s).
- `EVOLUTION_WEBHOOK_EVENTS` incluye `MESSAGES_UPDATE`, `MESSAGES_DELETE`, `MESSAGES_EDITED` y `SEND_MESSAGE`.

### 14.5 Web (`features/inbox/messages/**`, `features/inbox/composer/**`)
Burbujas por tipo (`rich-bubble.tsx`), álbum con «+N», visor, reproductor de audio, grabadora (bloquear, pausar, escuchar antes de enviar), adjuntos (botón, arrastrar, pegar), menú de acciones con lo no permitido deshabilitado y su motivo, «Destacados», «Eliminados» (admin) y Configuración › Bandeja (`tabs/inbox-tab.tsx`).

## 15. Trazabilidad completa de mensajes

Eliminar desde el CRM también borra en WhatsApp; lo que un asesor borra desde el celular o el cliente borra sigue en el CRM con su etiqueta «eliminado». Si alguien edita un mensaje, el CRM lo marca «editado» y muestra el texto anterior y el actual. El Empleado IA ve todo esto pero no edita ni borra mensajes.

### 15.1 Borrados y ediciones por origen
| Origen | Qué llega | En el CRM (`message_revisions`) |
|---|---|---|
| El cliente borra | Evolution `MESSAGES_EDITED` (`REVOKE`) y/o `MESSAGES_DELETE`; Instagram `is_deleted`; Meta no lo notifica | «Eliminado por el cliente» |
| Un asesor borra/edita desde el celular | Igual, sobre un mensaje del equipo | «Eliminado desde el celular» / «Editado» |
| «Eliminar para todos» (CRM) | `deleteMessageForEveryone` (≤ 48 h) | «Eliminado para todos por <asesor>» |
| «Eliminar para mí» (CRM) | Nada en WhatsApp | «Mensaje oculto por <asesor>»; el admin restaura |
| El cliente edita / edición desde el CRM | `MESSAGES_EDITED` / `chat/updateMessage` (≤ 15 min) | «Editado» + historial |

- **Quién lo hizo sale del mensaje guardado**, no del `fromMe` del evento. **Eco del CRM:** antes de llamar al proveedor el mensaje queda con `pending_action` (`edit` | `delete`, 2 min); si el eco llega antes de que el CRM guarde, se ignora y se registra UNA revisión. Un fallo del proveedor quita la marca (502).
- **Evolution 2.3.x:** ediciones y borrados llegan en `MESSAGES_EDITED` con el `protocolMessage` (`{ key, type: 'REVOKE'|'MESSAGE_EDIT', editedMessage }`); `MESSAGES_DELETE` = `{ ...key, status: 'DELETED' }`. Se aceptan las dos formas.

### 15.2 Estados («Info del mensaje»)
⏱ pendiente · ✓ enviado · ✓✓ gris entregado · ✓✓ azul leído · ⚠ no entregado con «Reintentar» (`POST /v1/conversations/:id/messages/:messageId/retry`, `conversations:write`: solo mensajes del equipo en `failed`; revalida bloqueo, ventana y anti-spam). Columnas `sent_at`, `delivered_at`, `read_at` desde Evolution `MESSAGES_UPDATE` y Meta `statuses[]`; en vivo con `message.updated` (`change: 'status'`).

### 15.3 «Escribiendo…»
**Del cliente** (Evolution `PRESENCE_UPDATE`) → SSE `conversation.typing` (`composing` | `recording` | `paused`), caduca a los 8 s. Baileys solo la entrega de contactos suscritos: al abrir el chat (`POST /read`) se llama `POST /chat/sendPresence` con `presence: 'paused'` (máx. una vez por minuto por chat). Meta no la envía. **Del asesor:** `POST /v1/conversations/:id/typing` (`conversations:write`) cada 4 s como máximo; se apaga en Configuración › Bandeja (`share_typing`).

### 15.4 Configuración › Bandeja › Trazabilidad (`tenants.settings.inbox`)
`deleted_content_visibility` (`team` por defecto · `writers` · `admins`), `hide_for_me` (`team` · `author_and_admins` · `admins`), `delete_for_everyone` (igual; por defecto `author_and_admins`) y `share_typing` (sí). Paridad: quien no puede ver el contenido recibe el mensaje con `content: ''`, sin `media` y con `contentWithheld: true` (también en `revisions`); lo que no puede hacer responde 403 y la UI lo deshabilita con el motivo.

### 15.5 Asistente de IA
Lo borrado o editado llega a la IA MARCADO (`messaging/ai-trace.ts`) y la regla de cómo tratarlo va en el contexto solo cuando hay marcas (`apps/ai/agent/engine/trace.py`). La IA no tiene herramientas para editar ni borrar mensajes.

### 15.6 Supresión (Ley 1581)
`suppressLead` borra DE VERDAD el lead y en cascada sus mensajes y `message_revisions`, y por el outbox todos los archivos de sus conversaciones. Un archivo **reenviado a otro cliente** no se borra. Prueba: `tests/modules/data-rights/suppress-trace.int.test.ts`.

### 15.7 Web
Menú de un mensaje (`messages/menu-model.tsx`) con tres puertas: chevrón/teclado (Mayús+F10), clic derecho (`messages/context-menu.tsx`) y pulsación larga (500 ms). Selección múltiple: Copiar, Destacar, Reenviar (hasta 5 chats) y Eliminar para mí. «Editado» abre el historial al pasar el mouse.

## 16. El lead nace cuando la persona escribe o responde

Si el equipo escribe primero desde el CRM, el chat se crea pero la persona queda como **contacto**, no como lead.

### 16.1 Modelo: CONTACTO y LEAD en la misma fila
Conversaciones, citas, consentimientos, bloqueos y alias cuelgan de `leads`, así que el contacto vive en la MISMA fila: `leads.lead_since TIMESTAMPTZ`. `lead_since` NULL = **contacto** (el equipo escribió primero y la persona aún no responde: aparece en la Bandeja, su perfil y su ficha por id); con fecha = **lead** (aparece en todo: Leads, tablero, dashboard, reportes, plan, API pública).

Nace **contacto**: chat nuevo de la Bandeja (`inbox/new-chat.ts`), lo que se escribe desde el celular de la línea QR a un desconocido (`messaging/echo.ts`) y desde la app de Instagram/Messenger; con asistente APAGADO (`human_started`); nunca para excluidos, bloqueados, revocados, spam ni grupos. Nace **lead**: la persona escribe por cualquier vía, llena un formulario del portal, el equipo lo registra a mano o por importación, o llega por la API.

### 16.2 Promoción (`leads/contact.ts`, `promoteContact`)
Al primer mensaje del cliente, formulario del portal, registro manual (`POST /v1/leads` con su número) o importación: `lead_since = created_at = now()`, se registran el uso del plan, `lead.created` (webhooks y tiempo real) y auditoría. El asistente **sigue apagado** en ese chat hasta que una persona lo encienda. Un revocado que escribe no se promueve.

### 16.4 Consultas de `leads`
Filtran `lead_since IS NOT NULL` (`isLead` / `IS_LEAD_SQL` / `VERIFIED_LEAD_SQL` de `leads/review-sql.ts`): listado, tablero, contadores, búsqueda, API pública, plan, dashboard, chat IA de reportes y plataforma. No filtran: la Bandeja y el perfil, la ficha por id (`isContact`), identidad/fusión/bloqueos/exclusiones, derechos del titular, citas, escalaciones y automatizaciones por conversación.

### 16.5 Contratos
`leadSchema` suma `isContact` y `leadSince`; `inboxQuerySchema.contacts` («Sin respuesta»); `NewChatResult.contactCreated`; auditoría `contact.created`. No hay limpieza automática de contactos que nunca responden (se perdería la evidencia); el equipo puede eliminarlos o suprimirlos.

## 17. Foto de perfil del contacto en toda la Bandeja

La foto se guarda en el almacenamiento de la plataforma y se muestra en lista, cabecera y perfil; sin foto, iniciales.

- **Almacenamiento** (`contact_avatars`, migraciones 0349/0350; `modules/inbox/avatar.ts`): una fila por lead con `status` (`none` · `processing` · `ready` · `failed`), `source_hash`, claves de miniatura (128×128) y grande (≤ 640 px). Archivos en `<tenant>/contact-avatars/<lead>/`, FUERA de la lista blanca de `/media`. El servicio `media` (cola `media-avatar`, libvips) los genera.
- **Descarga:** ≤ 256 KB, solo `https` de `*.whatsapp.net` o `*.fbcdn.net`, JPEG/PNG/WebP, redirecciones a mano (máx. 3) re-validadas. El enlace del CDN caduca: no se guarda.
- **Cuándo** (trabajo `contact-avatar`, concurrencia 2): mensaje por QR de un contacto sin foto o consultada hace > 3 días; «Nuevo chat» por QR; abrir «Info. del contacto»; como máximo un encolado cada 10 min. Sin foto o privada: se borra la guardada; proveedor caído: no se borra nada. Meta de WhatsApp no entrega foto.
- **API:** `lead.avatarUrl` en la bandeja y `avatarUrl`/`picture` en el perfil; `GET /v1/inbox/:id/avatar?size=thumb|full&v=…` (`conversations:read`; ajeno o inexistente = el mismo 404; `Cache-Control: private, max-age=86400`). **Paridad:** solo lectura no recibe la foto. Tiempo real: `conversation.avatar`. Web: `InboxAvatar`; mock `mocks/handlers/inbox-avatars.ts`.

### 17.1 Sin archivos huérfanos
La fila `contact_avatars` se va en cascada con el lead, pero los archivos no (`modules/inbox/avatar-cleanup.ts`): la transacción del borrado emite `contact_avatar.purge` (`{ leadIds, keys }`) por el outbox y el manejador borra después de confirmar. Regla única: se borra una carpeta si el lead ya no existe Y ninguna fila `contact_avatars` usa sus archivos. Vías: `leads/service` `deleteLead`, `data-rights/suppress.ts`, `inbox/new-chat-rollback.ts` y la unión de leads (`leads/merge-core.ts`: el que queda hereda la foto del absorbido si no tiene una lista). **Barrido diario** (`contact-avatar-sweep`, 03:55 UTC, `avatar-sweep.ts`) para lo que no pasa por la app: recorre `<tenant>/contact-avatars/<lead>/` por lotes de 200, con topes por corrida (5000 inmobiliarias, 20 000 carpetas por inmobiliaria, 2000 borrados).

### 17.2 Instagram y Messenger
Misma vía que WhatsApp por QR (refresco cada 3 días); `integrations/meta-messaging/provider.ts` implementa `contactProfile` con el token del canal.

| Vía | Petición | Permisos |
|---|---|---|
| Instagram (inicio de sesión de Instagram) | `GET graph.instagram.com/{IGSID}?fields=name,username,profile_pic` | `instagram_business_basic` + `instagram_business_manage_messages` |
| Instagram vía página de Facebook | `GET graph.facebook.com/{IGSID}?fields=name,username,profile_pic` | `instagram_basic`, `instagram_manage_messages`, `pages_manage_metadata`, `pages_read_engagement`, `pages_show_list` |
| Messenger | `GET graph.facebook.com/{PSID}?fields=first_name,last_name,profile_pic` | «Business Asset User Profile Access» (Advanced Access) |

`profile_pic` → se guarda; sin foto → se borra la guardada; otro 4xx u objeto vacío → `'unsupported'` (iniciales; no se borra lo guardado); 5xx, 429 o red → `'skipped'` (se reintenta). Hosts aceptados: `*.cdninstagram.com`, `*.fbcdn.net` y `platform-lookaside.fbsbx.com`.

## 18. «Escribiendo…» y «pensando…» del Empleado IA; traza del turno

**Hacia el cliente** (`modules/messaging/assistant-activity/`): desde que entra el turno hasta que sale la respuesta el cliente ve «escribiendo…» (nunca con el Empleado IA en pausa, la conversación tomada o cerrada). Se apaga en Configuración › Bandeja (`inbox.assistant_typing`, por defecto encendido). QR: `/chat/sendPresence` `composing` en bucle de 12 s, `paused` al terminar. Meta: `status: read` + `typing_indicator` renovado cada 12 s. Instagram/Messenger: `typing_on`/`typing_off`. Twilio: nada.

**En el CRM:** `conversation.typing` lleva `actor: 'customer' | 'assistant'` y, para el Empleado IA, `state: 'thinking' | 'composing' | 'paused'` y el `step`; lo publica `bot-gateway/activity-step.ts` solo con un turno activo, la web lo apaga a los 30 s sin latido y nunca se guarda como mensaje. El chat de prueba de `/empleado-ia` usa `assistant.test_activity` (solo admin) y `POST /v1/assistant/test-chat` trae `turnTrace`.

**Traza del turno** (`assistant_turn_traces`, migraciones 0362/0363): pasos (herramienta, éxito, duración y resumen con claves conocidas, nunca argumentos libres), razonamiento del proveedor si lo entrega (máx. 4000 caracteres) y, si no respondió, por qué. Todo pasa por `maskSensitive`. Va en `Message.assistantTrace` para los roles que ven la conversación; nunca entra en el historial de la IA. Retención 90 días (`ASSISTANT_TRACE_RETENTION_DAYS`); se borra con la conversación y con la supresión.

## 19. Al devolverle el control al Empleado IA, atiende lo pendiente

Cuando una persona reactiva al Empleado IA, este revisa la conversación; el código solo decide SI corre un turno, la IA decide si responde. **Disparo** (`messaging/pipeline/resume.ts`): outbox `lead.bot_unpaused` con `by: 'team'` (soltar o encender en la Bandeja, reanudar en el lead, `#ia on`) y la escalación resuelta que reactiva; las reactivaciones automáticas no.

**Compuertas** (`pipeline/resume-gates.ts`): (1) lo último sin borrar es del cliente (las notas internas no cuentan); (2) tiene menos de `settings.inbox.assistant_resume_max_hours` (1–168, por defecto 24; si no, `stale` y el panel avisa); (3) las mismas condiciones que un entrante (chat cerrado o en pausa, Empleado IA apagado, bloqueado/excluido, escalación abierta, vía conectada, ventana de 24 h, modo prueba); (4) un solo turno (`JOB_NAMES.reply`, lock `wa-reply-conv:<id>`). La traza lleva `trigger = 'resume'` y el monitor `resume_turn`. `POST /v1/conversations/:id/release` devuelve `assistantResume` (`reply` | `stale` | `none`).

## 20. «Sin respuesta»: el Empleado IA decide no contestar un turno, sin pausar

Ante un mensaje que no pide nada («ok gracias 👍») la IA puede usar `sin_respuesta(motivo)`: devuelve `skipped_reason: 'no_reply'` y la API (`messaging/pipeline/no-reply.ts`) no envía nada, no pausa, no escala ni lo cuenta como falla. Más de `no_reply_max_streak` (por defecto 3) seguidos → nota interna y aviso al asesor o al equipo. Detalle en `ASISTENTE-CONFIGURABLE.md` §23.

## 21. Un chat por persona

La Bandeja muestra una fila por contacto y su hilo une todas sus conversaciones, aunque hayan entrado por dos números. **Fila = su conversación más reciente** sin eliminar y con mensajes (`latestOfContactExpr`, `inbox/contact-thread.ts`, en `scopeConds`); su estado (no leídos, tomar, pausa, escalada, etiquetas, fijar, filtros) es el de la fila vigente y los contadores son personas. **Eliminar chat** marca TODAS las conversaciones del contacto con la misma `deleted_at`. `GET /v1/inbox/:id` con una conversación anterior responde la fila vigente. **Hilo:** `GET /v1/conversations/:id/messages?thread=contact` trae esa conversación y las anteriores del lead, con `conversations` en cada página y el separador `conversation-divider.tsx`; las acciones sobre un mensaje van a la conversación DEL MENSAJE (`ownerOf`); búsqueda, adjuntos y destacados cubren todo el hilo. Pruebas: `apps/api/tests/modules/inbox/contact-thread.int.test.ts`. El copiloto en la Bandeja: `COPILOTO.md` §8.

## 22. Grupos de WhatsApp en la Bandeja

Regla X5 (`COPILOTO-REGLAS.md`): los grupos donde está una línea por QR (Meta no tiene grupos) se ven en **Bandeja › Grupos**. Un grupo es un chat del EQUIPO, no un cliente.

- **Datos (0491):** `whatsapp_groups` (por línea y grupo: `jid …@g.us`, asunto, lectura) y su conversación con `group_id` y `lead_id` NULO (CHECK: exactamente uno). `messages.author` (jsonb) guarda el autor de cada mensaje (clave opaca, celular y/o LID, nombre, persona del copiloto; `line` = lo envió la línea). RLS por inmobiliaria; dos líneas en un grupo = dos chats.
- **Entrada** (`modules/inbox-groups/store.ts`, llamado por `pipeline/inbound.ts` ANTES del copiloto): todo mensaje de grupo (también `fromMe`) se guarda UNA vez, sin el historial viejo al reconectar; el nombre sale de `/group/fetchAllGroups` como máximo una vez al día; el monitor guarda solo el celular ENMASCARADO.
- **La IA nunca lee ni contesta un grupo.** La multimedia va por `processMedia` en modo `team_chat`: notas de voz solo con el transcriptor propio; nunca se describe una foto ni se resume un documento. El **copiloto** atiende solo cuando lo mencionan o le responden (`copilot/handler.ts`; bitácora en `copilot_messages`); su traza solo la ve el administrador.
- **Interruptor** `settings.inbox.show_groups` (Configuración › Bandeja, `settings:manage`; por defecto encendido): apagado, no se guarda nada nuevo, `GET /v1/inbox/groups` responde `{ enabled: false, items: [] }` y el resto, 404.
- **Rutas** (`route-policies-inbox.ts`, `route-io/inbox.ts`, `inbox-groups.ts`): `GET /v1/inbox/groups`, `GET /v1/inbox/groups/:id`, `POST /v1/inbox/groups/:id/read` (`conversations:read`). Responder (`POST /v1/conversations/:id/messages`) sale por la LÍNEA del grupo, cita con el autor del citado, sin ventana de 24 h ni anti-spam. Solo texto y citas (`GROUP_FEATURES`): fotos, notas de voz, reacciones, editar, eliminar para todos y reenviar → 422. Lo de clientes (perfil, pausar IA, tomar, escalar, bloquear, eliminar chat) trata un grupo como inexistente (404): `messaging/conversation-kind.ts`.
- **Permisos:** los tres roles con Bandeja ven los grupos; las API keys no. Los celulares van enmascarados para solo lectura; el LID nunca sale de la API.
- **Web** (`features/inbox/groups/**`): chip «Grupos», el MISMO hilo (`MessageThread` + `RichBubble`) y compositor, **Info. del grupo** en lugar del panel del lead; URL `?v=groups&g=<conversación>`. Pruebas: `apps/api/tests/modules/inbox-groups/grupos.int.test.ts`.

## 23. Respuesta sugerida por la IA para el asesor y resumen de audios largos

Un BORRADOR para el asesor; nunca se envía solo («Usar» lo pone en el cuadro de texto, «Otra» pide otro, ✕ lo descarta). **Cuándo:** botón ✨ «Sugerir respuesta» del compositor (`conversations:write`, no en grupos) y, si el admin lo enciende (`settings.inbox.ai_reply_suggest_on_take`, apagado por defecto), sola al TOMAR o abrir un chat cuyo último mensaje es del cliente.

- **API:** `POST /v1/conversations/:id/suggest-reply` `{trigger: button|take|open, fresh}` → `ReplySuggestion {text, gaps, forMessageId, cached, usage}` (`modules/inbox/suggest/`). Visibilidad = la de la fila de la Bandeja (ajeno = 404); sin mensaje del cliente → 409; tope diario por inmobiliaria (`ai_reply_suggest_daily_limit`, 10–2000, por defecto 200) → 429 `AI_SUGGEST_LIMIT`; 12/min por usuario y 120/min por inmobiliaria (`costly-limit.ts`); la IA falla → 502 `AI_SUGGEST_FAILED`. El mismo último mensaje reutiliza la sugerencia 15 min (salvo «Otra»).
- **Contexto (solo datos reales de ESTE cliente):** últimos 30 mensajes (sin notas internas ni lo eliminado), ficha sin teléfono, memoria del Empleado IA, citas abiertas e inmuebles conversados con precio y disponibilidad de HOY. Servicio de IA `/inbox/suggest-reply` (`apps/ai/agent/assist/`). Lo que no está en los datos vuelve en `gaps` («Confirma antes de enviar»).
- **Registro:** consumo en `ai_usage_*` con origen `suggest` y auditoría `conversation.reply_suggested` (nunca el texto). Web: `features/inbox/suggest/`; Configuración › Bandeja › «Ayudas de la IA para tu equipo».

**Notas de voz LARGAS de clientes:** con `voice_summary_clients` (apagado por defecto) y la nota ≥ `voice_summary_min_seconds` (20–600, por defecto 60), tras la transcripción se pide `/voice/summary` y queda en `messages.media.aiSummary`: «Resumen de la nota de voz», solo al equipo y si `show_transcripts` está encendido. Las del equipo al copiloto: `COPILOTO.md` §12.

## 24. Ecos del celular del negocio: propios vs. de una persona

Lo que sale del número del negocio vuelve como eco (`fromMe` por QR, `is_echo` de Instagram/Messenger). Si lo envió la **plataforma** se ignora; si lo escribió una **persona** desde la app, se guarda como mensaje del asesor (`human_via_provider`) y la IA se pausa. Regla (`modules/messaging/own-echo.ts`), **nunca por subcadena**:

1. `app_id` de nuestra app → propio; el de la bandeja de la página de Meta → persona.
2. **Id** igual al que devolvió el proveedor al enviar (`messages.whatsapp_message_id`) → propio.
3. **Texto completo** normalizado de un envío de la plataforma a ESE chat en los últimos 15 min → propio (cuentan contenido, pie de foto, cada trozo de un texto largo y el menú numerado).
4. **En vuelo:** sin coincidencia, con id, y la plataforma envió algo a ese chat hace ≤ 30 s → se reprograma UNA vez (`echoRecheck`, 10 s); si sigue sin coincidir, persona.

Limitación: los avisos sin fila en `messages` (respuesta del propietario al cliente, `owner-replies.ts`) vuelven como eco de «persona». Pruebas: `tests/modules/messaging/own-echo.test.ts` y `own-echo.int.test.ts`.
