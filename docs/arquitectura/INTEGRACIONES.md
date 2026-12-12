# Integraciones, pipeline de mensajería (WhatsApp, Instagram, Messenger) y jobs

> Código: `apps/api/src/{integrations,jobs}/**` y `apps/api/src/modules/{whatsapp,webhooks,messaging,bot-gateway,integrations,documents}`.
> Contratos: `packages/contracts/src/{whatsapp,integrations,conversations,documents}.ts` y `docs/api/ai-service.md`
> (parte B = bot-gateway). Las pruebas usan HTTP simulado y PostgreSQL real; lo que depende de una cuenta externa
> solo se confirma con credenciales reales (§9).

## 1. Arquitectura

```mermaid
flowchart LR
  P[Proveedor WhatsApp\nEvolution / Meta / Twilio] -->|webhook firmado| W[/webhooks/whatsapp/:provider/:channelId/]
  W -->|200 inmediato| Q[(pg-boss\nwhatsapp-inbound)]
  Q --> I[processInbound\ndedup · excluidos · propietario · lead · multimedia]
  I -->|buffer 5 s / 20 s| R[(whatsapp-reply\nstately por tenant:teléfono)]
  R --> L{lock advisory\ntenant:teléfono}
  L --> AI[Servicio IA\nPOST /agent/run]
  AI -->|tools| GW[/internal/bot/*\nbot-gateway/]
  L --> S[Envío: texto + álbum\nreintentos → pending_messages]
  M[Módulos de negocio] -->|emitDomainEvent tx| OB[(outbox_events)]
  OB -->|LISTEN + sondeo| D[Despachador outbox\nnotificaciones · RAG · respuestas manuales]
  C[Cron pg-boss] --> J[recordatorios · reintentos · limpieza · avisos]
```

- **Runtime** (`integrations/runtime.ts`): `fetch`, reloj, IA, proveedores, cola y `sleep` son inyectables. Dedup,
  buffer y locks viven en PostgreSQL. Sin credenciales nada se rompe: `providerConfigured=false`, el pipeline
  registra sin responder y las notificaciones caen a correo y luego a `notification_logs` (`failed`).

## 2. Matriz de proveedores

Instagram y Messenger: §15 (misma interfaz `MessagingProvider`).
| Capacidad | Evolution API v2.3.x | Meta Cloud API | Twilio WhatsApp |
|---|---|---|---|
| Plantillas | Texto equivalente | Aprobadas + quick reply `action:appointmentId` | Content API (`ContentSid`) o texto |
| «Escribiendo…» / grupos | `/chat/sendPresence` / sí (`@g.us`) | `typing_indicator` / no | no / no |
| Verificación del webhook | `x-webhook-secret` (secreto por canal, se guarda su SHA-256) + `apikey` | `X-Hub-Signature-256` + GET `hub.verify_token` | `X-Twilio-Signature` |
| Comandos `#ia` / escritura | Sí (ve los mensajes propios) | No | No |

Plantillas: `integrations/whatsapp/template-specs.ts` (botones de `cita_visita_propietario`:
`confirm|reschedule|unavailable:<appointmentId>`; `seguimiento_cliente`: `RECORDATORIOS-MATRIZ.md` §7.1).

## 3. URLs de webhook y conexión
URL de cada canal: `{WHATSAPP_WEBHOOK_BASE_URL | API_PUBLIC_URL}/webhooks/whatsapp/{provider}/{channelId}` (la
devuelve `GET /v1/whatsapp/channels` en `webhookUrl`).
- **Evolution (QR):** `EVOLUTION_API_URL` + `EVOLUTION_API_KEY` (§8). `POST /v1/whatsapp/numbers` crea la instancia
  con **token propio** (el webhook lleva `apikey: <token>`, nunca la clave global) y devuelve el QR; la web sondea
  `…/status` y recibe `whatsapp.status` por SSE. Al escanear, `CONNECTION_UPDATE` revela el número y la API lo asigna
  a su bandeja. Evolution llama al webhook por `EVOLUTION_WEBHOOK_BASE_URL` (red interna).
- **Meta Cloud API:** app con el producto WhatsApp, número, WABA, token permanente de un usuario del sistema
  (`whatsapp_business_messaging`, `whatsapp_business_management`) y `META_APP_SECRET`. «Pega el token»:
  `POST /v1/whatsapp/meta/discover {accessToken}` → elegir número → `POST /v1/whatsapp/meta/connect` (registra con
  PIN si hace falta y suscribe la app con `override_callback_uri` = `…/webhooks/whatsapp/meta/<vía>`; si no es
  posible, URL compartida `…/webhooks/whatsapp/meta`, enrutada por `phone_number_id`). Embedded Signup:
  `POST /v1/whatsapp/meta/embedded-signup` (`META_APP_ID` + `META_WA_CONFIG_ID`). Plantillas (`es`): «Crear las que
  faltan» (`…/routes/:routeId/templates/sync`).
- **Twilio:** `POST …/connect` `{provider:'twilio', accountSid, authToken, fromNumber, messagingServiceSid?}` y
  `webhookUrl` en «A message comes in» (la firma se valida con esa URL exacta). Content SIDs opcionales
  (`PUT /v1/whatsapp/channels/:id/templates`); sin ellos, texto dentro de 24 h.

Cada canal de WhatsApp es una VÍA de un número (bandeja; `BASE-DE-DATOS.md`). Los endpoints de Meta se prueban con
fixtures (`tests/support/whatsapp-fakes.ts`): valídalos con una cuenta real.

## 4. Pipeline entrante (`modules/messaging/pipeline/`)

1. Webhook verificado → 200 inmediato; cada mensaje normalizado (`InboundMessage`) se encola.
2. `whatsapp-inbound`: `fromMe` (`#ia on|off|pausar|activar|excluir|incluir`) · grupos ignorados · dedup
   `inbound_dedup(provider, channelId:messageId)` · excluidos/spam (solo log) · respuesta de propietario · lead +
   conversación vigente + mensaje del usuario. Multimedia: descarga → storage → `pipeline/media-understanding.ts`
   (nota de voz → `/media/transcribe`, imagen → `/media/describe`, PDF/texto → `/media/document`, con la cadena de
   la Consola › IA y topes de Configuración › Bandeja; si nadie puede → respuesta honesta; video → respuesta fija).
   Con el Empleado IA deshabilitado o en pausa se avisa al asesor (máx. 1 cada 10 min); si no, programa
   `whatsapp-reply` (5 s texto, 20 s multimedia, `singletonKey tenant:teléfono`).
3. `whatsapp-reply`: lock advisory `wa-reply:tenant:teléfono` (tomado → reprograma a 20 s) · debounce · junta los
   mensajes sin responder · contexto SOLO del lead del trabajo: ventana reciente (16 000 car. / 40 mensajes),
   perfil y resumen de `lead_memory`, credencial firmada del turno (`turn_token`), citas activas, `bot_prompt`, RAG
   (`/embeddings` → `match_documents`), propiedades mostradas · IA `/agent/run` · envío por bloques con el álbum de
   cada propiedad (sin repetir; videos ≤ 16 MB o enlace) · registro con `delivery_status`.
   - **Filtro de salida** (`output-filter.ts`): teléfonos/correos ajenos, nombres de propietarios, coordenadas y
     credenciales se enmascaran (`[dato privado]`; queda `output_filter`/`blocked` en el monitor). Con
     `location_precision = approximate` solo se da barrio/zona y ciudad: la dirección exacta sale únicamente con la
     visita de ese cliente `confirmed` (`[dirección reservada]`).
   - **Multimedia que sale:** solo URLs del almacenamiento del PROPIO tenant o externas que pasan la protección SSRF
     (https, IP pública validada y fijada, sin redirecciones, ≤ 16 MB); `loadMedia` exige `tenantId`.
   - **Memoria** (`memory.ts`): se guarda el perfil y, con mensajes sin resumir fuera de la ventana, se llama a
     `/memory/summarize` tras responder. Solo se ofrece `status = 'active'`: cada turno relee el estado de lo mostrado
     y descarta la media de no activas (`messaging/property-availability.ts`).
4. **Si la IA FALLA** (no configurada, caída, sin saldo, plazo o `fallback=true`) **al cliente no se le envía
   nada**: escalación `other` alta, monitor (`ai_failure`) y aviso al equipo (`IA-PROVEEDORES.md` §6). Si respondió
   vacío (o el filtro lo vació) sale `settings.bot_fallback_message` / `BOT_FALLBACK_MESSAGE` + escalación.
5. Envío: 3 reintentos (0,5/1/2 s) → `pending_messages` (backoff 1/2/4/8/16 min, máx. `retry_queue.max_retries`) →
   `dead`; los errores definitivos no se encolan.

**Respuestas del propietario** (`owner-replies.ts`, idempotentes y acotadas a sus propiedades): Confirmar →
`confirmed` + aviso al cliente (si la propiedad ya no está activa: escalación alta); Reprogramar → `cancelled` +
escalación `user_request`; Ya no disponible → propiedad `inactive` + `cancelled` + escalación `complex_question`.
Las respuestas manuales del asesor nunca se bloquean.

## 5. Bot-gateway (`/internal/bot/*`)

Contrato en `docs/api/ai-service.md` parte B. Auth: `Bearer API_SERVICE_KEY` + `X-Tenant-Id`; las claves API de
inmobiliaria reciben el mismo 401 que una credencial inexistente; `tenant_id` del cuerpo ≠ credencial → 403. Rate
limit por tenant (`BOT_GATEWAY_RATE_LIMIT`). Con `X-Bot-Turn` (firmada, 15 min) toda operación sobre leads queda
acotada al lead del turno (otro → 404). `create-appointment` y `get-owner-availability` dan 409
`PROPERTY_NOT_AVAILABLE` si la propiedad no está `active`; `create-escalation` deduplica.

## 6. Jobs (pg-boss 12, esquema `pgboss`, rol `app_admin`)

Colas, horarios y manejadores: `apps/api/src/jobs/` (ver su README).
| Cola | Cuándo | Qué hace |
|---|---|---|
| `whatsapp-inbound` / `whatsapp-reply` | por mensaje / buffer (`stately`) | Pipeline §4 |
| `retry-pending-messages`, `appointment-reminders` | cada minuto / 10 min | Reintenta `pending_messages` vencidos; recordatorios (`RECORDATORIOS-MATRIZ.md`; con la propiedad no `active`, aviso al asesor + escalación `complex_question`) |
| `bot-auto-despause`, `unanswered-conversations` | cada 15 / 5 min | Reactiva pausas automáticas (nunca `manual`) y cierra escalaciones viejas; último mensaje del cliente sin respuesta → escalación `unanswered` |
| `expire-pending-approvals`, `stale-conversations` | cada 5 min / hora | `pending_approval` vencida → `cancelled` + aviso + escalación `timeout` (y propuestas del copiloto → `expired`); cierra conversaciones sin mensajes (`settings.inbox.stale_conversation_hours`) |
| `maintenance-cleanup` / `media-cleanup` | 03:15 / 03:45 UTC | TTL de `inbound_dedup`, outbox y webhooks; multimedia huérfana y subidas incompletas |
| `contact-avatar`, `instagram-token-refresh` | por mensaje / 04:20 UTC | Foto de perfil (`CANALES-Y-BANDEJA.md` §17); renueva el token de Instagram (60 días; si falla, `token_refresh_error` y correo a admins) |
| `media-image` / `media-video`, `external-sync` | por archivo / por cambio | Servicio `media` (`MULTIMEDIA.md`); sincronización con Wasi/Notion (§16) |
| `whatsapp-reception-watch` | cada 2 min | Recepción de líneas QR (§8.3) y caídas de canales (§8.4) |
| `team-reports`, `ai-failure-alerts` | cada 5 min / cada minuto | Avisos al equipo (`AVISOS-AL-EQUIPO.md`) y fallas de la IA (`IA-PROVEEDORES.md` §6) |
| `outbox-dispatch` | cada minuto (respaldo) | Además del bucle continuo (§7); webhooks salientes (§14) |

Cada automatización se activa por inmobiliaria (`tenant_automations`). `JOBS_ENABLED=false` → cola en memoria sin
cron (solo depuración). **Cola muerta:** un trabajo que agota sus reintentos no se pierde (outbox `dead_at`,
`pending_messages` en `dead`); deja un paso `dead_letter` en el monitor y avisa a la plataforma (tema `infra`) y, si
le afecta, a la inmobiliaria (tema `attention`), a lo sumo una vez por ventana.

## 7. Outbox → manejadores

Despachador (`jobs/outbox.ts`): `FOR UPDATE SKIP LOCKED` + arrendamiento 5 min; error → backoff `5 s·2^(n-1)` (máx.
30 min); tras `JOB_OUTBOX_MAX_ATTEMPTS` → `dead_at`. Despierta con `LISTEN outbox_events` y sondea cada `JOB_OUTBOX_POLL_MS`.

| Evento | Manejador |
|---|---|
| `appointment.created` | Asesor (`contact_for_visits` → asignado → admin): `cita_agendada`; propietario con aprobación: `cita_visita_propietario`; cliente si es manual. Idempotente (`notification_logs` + lock por cita) |
| `appointment.confirmed` / `cancelled` / `rescheduled` / `escalated` | Avisos a asesor, propietario y cliente según quién actuó; `escalated` = escalación `complex_question` alta (deduplicada) |
| `escalation.created` / `assigned` / `resolved` | Aviso al asignado o admin (+ correo si `email_on_escalation`); `resolved` → `unpauseBot` (salvo pausa manual) |
| `message.outbound_requested`, `document.uploaded` | Envía la respuesta manual (`delivery_status`); RAG: texto → `/chunk` → `/embeddings` (lotes de 64) → `document_chunks` |
| `property.deactivated`, `billing.lead_quota_alert` | Aviso al asesor si el propietario no tiene disponibilidad; la segunda es interna (solo con `PLAN_LIMITS_ENABLED=true`) |
| `webhook.endpoint_disabled`, `lead.suppressed`, `contact_avatar.purge`, `external_sync.requested` | Internos: aviso a admins, borrado de archivos del titular suprimido y de avatares huérfanos, encolado de `external-sync` |

**Fan-out de webhooks:** antes del manejador se crean las entregas de `webhook_deliveries` para los endpoints del
MISMO tenant suscritos al tipo (§14). **Notificaciones** (`messaging/notifier.ts`): WhatsApp por el canal del
tenant; si no hay canal o falla y hay correo → SMTP; cada intento queda en `notification_logs`. Los textos de los
avisos al equipo se editan en Configuración › Notificaciones (`settings.notifications.staff_texts`; variables en
`packages/contracts/src/staff-notices.ts`, defaults en `STAFF_NOTICE_DEFAULTS`).

## 8. Evolution (WhatsApp por QR)

### 8.1 Local
`docker compose -f infra/docker/compose.dev.yaml --profile evolution up -d evolution` con las claves `EVOLUTION_*` de
`infra/docker/.env` (`setup-env`) y, en `apps/api/.env`, `EVOLUTION_API_URL=http://evolution:8080`, `EVOLUTION_API_KEY`
y `EVOLUTION_WEBHOOK_BASE_URL=http://api:4100`.

### 8.2 Producción: Evolution propio

Servicios `evolution` (imagen oficial) y `evolution-db` (`postgres:18-alpine`) en `infra/docker/compose.yaml`, **solo
con el perfil `evolution`** (`COMPOSE_PROFILES=evolution`); sin él el panel muestra la vía QR «no configurada». Redes
internas `evolucion-api` y `evolucion` más `salida`; sin puertos publicados. `compose.yaml` fija `EVOLUTION_API_URL` y
`EVOLUTION_WEBHOOK_BASE_URL` y pasa `EVOLUTION_API_KEY` (secreto `evolution_api_key`). Caddy responde 404 a
`/api/webhooks/whatsapp/evolution*` desde Internet; `cap_drop: [ALL]`; `WEBHOOK_GLOBAL_ENABLED=false`. Activación:
`CANALES-Y-BANDEJA.md` §12.3.

### 8.3 Vigilancia de RECEPCIÓN de las líneas por QR

Tras reiniciar Evolution, una instancia puede figurar `open` y enviar pero no recibir (solo el QR lo arregla).
- **Prueba de recepción** (`whatsapp_reception.last_inbound_event_at`): la anota el webhook con cada evento que
  viene de WhatsApp (mensaje, `MESSAGES_UPDATE`, presencia, edición o borrado), no con `SEND_MESSAGE`,
  `CONNECTION_UPDATE`, `QRCODE_UPDATED` ni ecos propios.
- **Señal** (`modules/whatsapp/reception/watch.ts`): un saliente aún en `sent` hace más de `threshold_minutes` (10)
  y posterior a la última prueba y conexión → `restart` UNA vez; sin pruebas tras `restart_wait_minutes` (5) =
  «Sin recepción» y aviso UNA vez (paso `reception_watch`). Ajustes en Configuración › WhatsApp.

### 8.4 Aviso cuando un canal se CAE

Una vía que pasa a `disconnected`/`error` sin desconexión manual queda con `down_since`. `whatsapp/channels/down-watch.ts`
avisa UNA vez a los destinos de Avisos si la caída supera 3 min (paso `channel_watch`) y avisa de la reconexión; el
panel muestra «Se desconectó sola (desde HH:MM)» y solo el admin tiene «Reconectar». Vale también para Instagram y Messenger.

## 9. Credenciales necesarias por cuenta externa

IA: `API_SERVICE_KEY` igual en `apps/api/.env` y `apps/ai/.env` y una clave de proveedor (`IA-PROVEEDORES.md`).
Evolution: §8. Meta: app + `META_APP_SECRET`, número, WABA, token permanente y URL HTTPS. Twilio: Account SID, Auth
Token y remitente. Instagram/Messenger: §15.5. Wasi/Notion: §16.1. Stripe y correo: `/v1/integrations/<tipo>` o env.

## 11. Stripe y panel de conectores

Stripe: firma `Stripe-Signature` sobre el cuerpo crudo; dedup por `event.id` en `inbound_dedup` (≥ 96 h); en
`customer.subscription.*` e `invoice.payment_failed` se relee la suscripción y se aplica ESE estado (402 solo con
`PLAN_LIMITS_ENABLED=true`). Panel (`apps/web/src/features/settings/`, `integration-fields.ts`): al guardar, prueba
de conexión que dice QUÉ falta (`modules/integrations/readiness.ts`), validada con `INTEGRATION_UPDATE_SCHEMAS[kind]`.

## 13. Mapas: teselas, geocodificación y lugares cercanos

Sin claves de pago y **todo propio** (`MAPA-PROPIO.md`): el navegador solo habla con tu dominio; búsqueda, dirección
y lugares cercanos pasan por la API (proxy con caché) hacia un Photon interno. Los servicios públicos (OpenFreeMap,
Photon de komoot, Nominatim, Overpass) quedan de respaldo por variables.

- Teselas y glifos: `colombia.pmtiles` servido por `teselas` tras Caddy en `/tiles/*`; autocompletar, dirección y
  lugares cercanos: Photon propio (`http://photon:2322`), con `GEO_*_PROVIDER` / `GEO_PHOTON_URL` y los de la web
  `VITE_MAP_*` (`VARIABLES.md`). El Nominatim público tiene prohibido el autocompletar.

**Endpoints** (`packages/contracts/src/geo.ts`): `GET /v1/geo/{search,area,reverse,nearby}` (con sesión; `search` pide
`q` ≥ 3 letras y filtra por `GEO_COUNTRY_CODES`; `nearby` radio 200–2000 m) y el público
`GET /public/catalog/:slug/properties/:id/nearby` (20/min por IP, solo coordenadas PÚBLICAS). Respuesta
`{ items|place, available, source }`; si el proveedor falla o `GEO_ENABLED=false`: **200 con `available: false`**.
Caché en `geo_cache` (`GEO_CACHE_TTL_HOURS`, solo `app_admin`), espaciado por proveedor público
(`GEO_MIN_INTERVAL_MS`) y límite por tenant (`GEO_RATE_LIMIT_PER_MINUTE`).

**Direcciones colombianas** («Calle 7 #3A-2 a 3A-104», Chía): analizador puro en contracts (`colombian-address*.ts`);
el municipio sale de Photon (`photon-streets.ts`: dirección → formulario → inmobiliaria, con su `bbox`) y la
geocodificación es por cruce de vías (`address-geocoder.ts`, `crossing.ts`), con precisión `cruce`, `via` o nada.

**Ubicación aproximada** (`properties.location_precision`, por defecto `approximate`): el catálogo público, su SEO y
los lugares cercanos públicos NUNCA reciben el punto exacto: `publicCoordinates()` (contracts) lo desplaza 150–350 m
de forma determinista y la web dibuja un círculo de 500 m.

## 14. Webhooks salientes de la API pública

Destinos HTTP del cliente que reciben los eventos de SU inmobiliaria, firmados con HMAC-SHA256
(`X-Inmo-Signature: t=<unix>,v1=<hex>`). Contrato, reintentos y reglas SSRF: `API.md` §11.1.
Flujo: `emitDomainEvent` → `dispatchOutbox` → fan-out idempotente a `webhook_deliveries` → bucle con `SKIP LOCKED` +
arriendo → DNS, validación de IPs y conexión a la IP validada. 2xx = `succeeded`; otro resultado = `retrying` (1, 3,
9… min, máx. 12 h) hasta `WEBHOOK_MAX_ATTEMPTS` (`dead`, reenviable); fallos seguidos desactivan el endpoint y avisan al admin.

Código en `modules/webhooks-out/` (`ssrf.ts` y `sender.ts` con IP fijada, `signature.ts`, `dispatcher.ts`, `routes.ts`
en `/v1/webhook-endpoints`); constantes `WEBHOOK_*` en `config/constants.ts`.

## 15. Instagram Direct y Facebook Messenger (canales de Meta)

> Código: `integrations/meta-messaging/{provider,webhook}.ts`, `modules/whatsapp/channels/`, `modules/channels/routes.ts`
> (`/v1/channels`), `modules/messaging/{pipeline,echo,channel-window,notifier}.ts`. Contrato: `contracts/src/channels.ts`.

### 15.1 Modelo de canal e identidad del lead

- **Canal**: misma tabla `whatsapp_channels` con `channel_type` (`whatsapp|instagram|messenger`). `external_id` =
  id de la cuenta de Instagram (= `entry.id`) o de la página; único por proveedor (409 si ya está conectada).
  `/v1/whatsapp/channels` solo ve WhatsApp; `/v1/channels` ve todos.
- **Lead**: `leads.channel` + `channel_user_id` (IGSID/PSID) + `contact_channel_id` + `channel_handle`; identidad
  única por (tenant, canal, remitente). El teléfono es opcional fuera de WhatsApp (`update-lead` `contact_phone`).
- **WhatsApp ↔ Instagram no se fusionan solos**; si el teléfono coincide, `update-lead` deja una nota «Posible
  mismo cliente…». **Fusión manual** («Unir con otro», solo admin, `leads:delete`): `POST /v1/leads/:id/merge/preview`
  y `POST /v1/leads/:id/merge` con `confirm: true`; en una transacción mueve conversaciones, citas y demás
  relaciones, une memoria y datos, borra el fusionado y audita `lead.merged`; su identidad queda como **alias** en
  `lead_merges`.
- **Aislamiento**: buffer/lock `tenant:canal:IGSID`; la IA recibe solo datos de ESE lead (un cliente en WhatsApp e
  Instagram = dos leads, dos conversaciones, dos memorias).

### 15.2 Qué hace cada canal

- **Conexión y webhook**: Instagram con token de la cuenta profesional (`graph.instagram.com/me` + `subscribed_apps`)
  o vía página de Facebook (`loginType: facebook`); Messenger con token de página. `object: instagram` / `page`; GET
  `hub.verify_token`; POST `X-Hub-Signature-256`.
- **Salida**: `messaging_type: RESPONSE`; texto ≤ 1000 bytes en Instagram (por párrafos) y 2000 caracteres en
  Messenger, sin `*negritas*`. Imágenes de Instagram solo PNG/JPEG ≤ 8 MB (WebP → `/media/to-jpeg`; si no, enlace);
  videos ≤ 16 MB o enlace. Sin plantillas, grupos ni `#ia`.

### 15.3 Entrada: qué se hace con cada evento

- Texto, quick reply, postback y respuesta a historia: mismo pipeline (dedup por `mid`). Imagen/audio/archivo: se
  descarga de la CDN de Meta y se describe/transcribe; video → respuesta fija. Mención en historia y reacción: solo
  se registran; `is_deleted`, `is_unsupported`, `read` y entregas se ignoran.
- `is_echo` del asistente o del panel: se ignora (`app_id` propio, `mid` guardado o texto igual a un saliente
  reciente). `is_echo` escrito por una persona en la app: mensaje de asesor (`human_via_provider`) y **el Empleado
  IA queda en pausa** (la auto-despausa lo reactiva).

### 15.4 Ventana de 24 h y HUMAN_AGENT (nunca silencio)

El cliente que escribe abre una ventana de 24 h. Un asesor responde normal dentro de 24 h; entre 24 h y 7 días con
`MESSAGE_TAG` + `HUMAN_AGENT` (exige la función aprobada); después no se envía (`delivery_status = failed` + nota).
Los avisos automáticos al cliente solo salen dentro de 24 h y por SU canal; fuera, queda `notification_logs`
`failed`, una nota y un aviso al asesor. «Fuera de ventana» de Meta (código 10) = `ProviderError('outside_window')`,
definitivo.

### 15.5 Qué se necesita en Meta para activarlo

1. Cuenta de Instagram **profesional** («Permitir acceso a los mensajes») y, para Messenger, una página; una app de
   Meta for Developers (tipo Empresa) con el producto Instagram y/o Messenger.
2. **Permisos** (acceso avanzado + revisión + verificación del negocio para cuentas ajenas): Instagram
   `instagram_business_basic` + `instagram_business_manage_messages` (vía página: `instagram_basic`,
   `instagram_manage_messages`, `pages_manage_metadata`, `pages_show_list`); Messenger `pages_messaging`,
   `pages_manage_metadata`, `pages_show_list`; y la función **Human Agent**.
3. **Tokens**: Instagram de larga duración (60 días; lo renueva `instagram-token-refresh`); Messenger, de página
   (no vence). **Servidor**: `INSTAGRAM_APP_SECRET` y/o `META_APP_SECRET`, `META_APP_ID`/`INSTAGRAM_APP_ID`, opcional
   `META_WEBHOOK_VERIFY_TOKEN` y URL pública HTTPS.
4. **Conectar** en Configuración → Canales: la API verifica, suscribe la cuenta y muestra la **URL del webhook** y el
   **token de verificación** (una sola vez); pegarlos en la app de Meta y suscribir `messages`,
   `messaging_postbacks`, `message_reactions`, `message_echoes`. App propia del tenant →
   `/webhooks/{instagram|messenger}/{channelId}`; app de la plataforma → `/webhooks/{instagram|messenger}` con
   `META_WEBHOOK_VERIFY_TOKEN` (por `entry.id`). «Probar» en la tarjeta y un DM desde otra cuenta.

## 16. Wasi y Notion: sincronización de propiedades

> Código: `modules/external-sync/`, `integrations/{wasi,notion}`; contrato `contracts/src/external-sync.ts`; tabla `external_sync_refs`.

### 16.1 Cómo se configura

- **Wasi**: `id_company` + token (cifrado); obligatorios `defaults.id_country` y `defaults.id_region`/`id_city` para
  `default_city` (más `cities` para otras); opcionales `defaults.*` de moneda, disponibilidad, condición y usuario.
- **Notion**: token (cifrado), `database_id` (Propiedades) y `owners_database_id` (Propietarios) compartidas con la
  integración; opcionales `relation_property`, `property_map`/`owner_map`.
- Ambas con `config.sync_enabled`; solo cuenta la configuración PROPIA de la inmobiliaria (`source: 'tenant'`: las
  `WASI_*`/`NOTION_*` del servidor serían una sola cuenta). Sin credenciales o apagada no se emite ningún evento.

### 16.2 Flujo

Un cambio en propiedades o propietarios llama a `requestExternalSync` en la MISMA transacción → evento
`external_sync.requested` → cola `external-sync` (debounce 5 s); nunca hay llamadas externas dentro de la transacción
del usuario. El trabajo relee el estado ACTUAL (Wasi primero; Notion enlaza la ficha de Wasi) y, si `content_hash` no
cambió, no llama al proveedor. Un fallo deja `external_sync_refs.status = 'error'` con un motivo PROPIO en español
(nunca la respuesta del proveedor ni la URL, que en Wasi lleva el token): lo transitorio lo reintenta pg-boss;
credenciales o datos esperan a que se corrijan y se pulse «Reintentar». Manual: `POST
/v1/integrations/sync/properties/:id` y `POST /v1/integrations/:kind/sync` («Publicar todo»), permiso
`integrations:manage` (propiedad ajena = el mismo 404 que una inexistente).

### 16.3 Qué se envía y qué NO

**Wasi** (portal público de listados): EXACTAMENTE lo que muestra el portal (vista `public_catalog_properties` +
`publishablePropertyFilter`, rol `app_public`); lo que deja de cumplir se retira (`id_status_on_page` 2 Inactivo, 4
Eliminado). Se envían datos del inmueble, `reference`, precios solo si la inmobiliaria los muestra, dirección SOLO
con ubicación exacta, coordenadas SIEMPRE desplazadas (`approximateCoordinates`) y fotos publicables (máx. 20,
JPEG). NUNCA datos del propietario o asesor, notas internas, ubicación exacta ni fotos en revisión.

**Notion** (base interna): TODAS las propiedades con su estado y propietarios relacionados. **Los datos del
propietario son una transmisión a un tercero elegida por la inmobiliaria**.
**Límites**: Wasi no documenta borrar inmuebles ni imágenes; las bases de Notion deben tener las columnas del mapeo;
cambiar el contacto o la publicación en el portal no sincroniza («Publicar todo» lo corrige).

## 17. Identidad de un cliente de WhatsApp

El CRM reconoce al cliente escriba por número o con el nombre de usuario que Meta asigna. Código:
`integrations/whatsapp/{identity,evolution-identity,meta-identity}.ts`, `modules/leads/whatsapp-identity.ts`.

- **Qué entrega cada vía.** Evolution: teléfono en `key.remoteJid`; si el chat es `@lid`, a veces en `remoteJidAlt` o
  `senderPn`; sin número queda el **LID** (`<dígitos>@lid`: sirve para responder, no para llamar) y la unión ocurre
  cuando el número APARECE. Meta: puede llegar solo el **BSUID**. Twilio: `whatsapp:+57…`.
- **Modelo.** `leads.whatsapp_lid` y `whatsapp_bsuid` (únicas por inmobiliaria) junto a `phone` y `channel_user_id`
  (CHECK `leads_channel_identity_check`: al menos uno); `leads.phone` es NULL mientras WhatsApp oculte el número.
  Clave del remitente (buffer, lock, envío): teléfono › `<lid>@lid` › BSUID (`InboundMessage.waIdentity`).
- **Unión.** Un mensaje se atribuye al lead que tenga CUALQUIERA de sus identificadores (o alias en `lead_merges`);
  si apuntan a dos leads, se fusionan (`lead.merged`, `reason: whatsapp_identity`, actor `system`; `withMergeRights`
  eleva `app.role` a `admin` SOLO durante la fusión y en el mismo tenant). Instagram/Messenger NUNCA se unen solos
  con WhatsApp (§15.1) y el **nombre nunca participa**.
- **Nombre.** `leads.name_source` (`profile|client|agent|import`): **la IA recibe el nombre SOLO si su origen es
  `client` o `agent`** (`leads/name.ts`); el del perfil puede ser un apodo u ofensivo.
- **Panel y asistente.** Ficha y listas muestran «Número oculto por WhatsApp» (`phoneHidden`; el LID/BSUID NUNCA sale
  de la API). El asesor puede escribir el número (`leads:update`, auditado; si era de otro lead, se unen). El asistente
  pide el teléfono UNA vez y solo si hace falta (`apps/ai/agent/assistant/phone_request.py`).

## 18. Mensajes con opciones (menús que se pulsan)

Reglas `COPILOTO-REGLAS.md` D1–D4 (Meta = botones/lista; QR = menú numerado; encuestas no; elección idéntica por ambas
vías; editable por inmobiliaria; marcadores obligatorios). Código: `packages/contracts/src/menus/` y
`apps/api/src/modules/messaging/menus/`.

- **Meta Cloud API**: ≤ 3 opciones → **botones**; 4–10 → **lista**; la elección vuelve como `button_reply` /
  `list_reply` (`buttonPayload` = id `menu:…`). Si Meta rechaza el interactivo, sale el menú numerado. Límites en
  `contracts/menus/limits.ts` (un título largo se recorta con «…»).
- **Evolution (QR), Twilio, Instagram, Messenger**: **texto con menú numerado**; la elección vuelve como número,
  emoji o texto, y la cita elige el menú. Con Evolution nunca `sendButtons`/`sendList`/`sendPoll`.

**Flujo.** La IA (herramienta `ofrecer_opciones`, solo con menús encendidos) elige el CASO (`after_property`,
`after_listing`, `offer_slots` con cupos reales, `closing`); la API descarta casos apagados e inmuebles que no
estaban en el listado. `menus/send.ts` envía respuesta + introducción (con fotos, el menú va al final) y guarda
`messages.details.menu`. `menus/resolve.ts` acepta el menú CITADO o el vigente más reciente (24 h); un número suelto
solo cuenta si el menú es lo último que dijo el asistente; se guarda lo que ESCRIBIÓ más `details.choice`.
**Configuración** (`GET/PUT /v1/assistant/menus`, `assistant:configure`): tabla `message_formats` (`kind`
`assistant_menus` o `copilot_templates`); sin fila o con un documento inválido valen los del código. Panel: Empleado
IA › **Mensajes**.

**Para el copiloto.** Confirmar SÍ/NO: `deliverMenu(deps, channel, { menu, intro, source: 'copilot', config })` con ids
`menu:yes` / `menu:no`, interpretados con `matchMenuReply` o `buttonPayload`. Las plantillas
(`messageTemplateSchema`) rechazan las que quiten o escondan lo que protegen; `fillTemplate` pone los marcadores.

## 19. Búsqueda en internet del copiloto: SearXNG propio

Buscador **propio y gratis** para `web_search` del copiloto del EQUIPO (`COPILOTO.md` §13); no lo usa el Empleado IA.

- Servicio `searxng` en `compose.yaml` (imagen fijada por versión y digest; red interna `buscador` solo con `api`; sin
  puertos; endurecido) y `infra/docker/searxng/settings.yml` (`html` + `json`, `safe_search: 1`, `es-CO`; el tope lo
  pone la API por inmobiliaria). `secret_key` = secreto `searxng_secret` (`SEARXNG_SECRET`,
  `scripts/secretos-a-docker.sh`; vacío = en espera). API: `SEARXNG_URL=http://searxng:8080` (vacía = «sin
  servicio»); las páginas se leen con `safeFetch` (anti-SSRF). Desarrollo: perfil `buscador` de `compose.dev.yaml`.

**Puesta en marcha:** `SEARXNG_SECRET=$(openssl rand -hex 32)` en `infra/docker/.env` → `scripts/secretos-a-docker.sh`
→ `docker compose -f infra/docker/compose.yaml up -d searxng api` → probar `wget -qO-
'http://searxng:8080/search?q=prueba&format=json'` desde la API → encender «Búsqueda en internet» por inmobiliaria.

## 20. Proveedores de IA: qué modelos se ofrecen de verdad

La consola (`/plataforma/ia`, `modules/ai-providers/{catalog,verify}.ts`) descarta los modelos que no conversan por
texto y prueba cada uno con una llamada mínima (listar no garantiza que responda): `IA-PROVEEDORES.md` §3; modelos de
imagen en `COPILOTO.md` §10.6.

## 21. Llamadas de WhatsApp al copiloto: ElevenLabs Agents

Diseño y configuración: `COPILOTO-LLAMADAS.md`. Interfaz `integrations/voice/types.ts` (`VoiceAgentProvider`) con
`elevenlabs.ts` (firma `ElevenLabs-Signature: t=…,v0=…`, HMAC-SHA256 de `t.cuerpo`, tolerancia 30 min) y `fake.ts`.
Clave en Configuración › Integraciones › ElevenLabs; por inmobiliaria, `copilot_voice_settings`. Webhooks:
`/webhooks/voice/elevenlabs/<id>/{init,tools/pin,tools/copiloto,post-call}` (exigen `API_PUBLIC_URL` HTTPS). Evolution
(QR): evento `CALL` y `rejectCall`; no contesta con audio.
