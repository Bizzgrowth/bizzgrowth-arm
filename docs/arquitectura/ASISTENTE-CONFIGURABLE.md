# Asistente configurable: nodos, versiones en caliente, agenda y avisos

> **En corto:** el asistente (Empleado IA) se arma con nodos configurables desde el panel, con versiones publicadas
> en caliente, agenda robusta (un cupo, una cita) y avisos sin spam.

Toda regla del asistente se ajusta desde el panel **en caliente** (sin desplegar), solo por el rol `admin`, con borrador y publicación segura.

## 1. Principios

1. **El LLM decide; los nodos configuran.** Cada nodo aporta objetivos, conocimiento, herramientas y límites. Las conexiones son prioridades *sugeridas*; no hay árbol de estados ni respuestas fijas (salvo §5.3).
2. **Configuración = datos versionados.** Borrador editable → versión publicada **inmutable**. El pipeline lee la publicada en **cada turno**: publicar o volver atrás surte efecto en el siguiente mensaje.
3. **Garantías fijas fuera de la configuración:** seguridad, confidencialidad, Ley 1581, Ley 2300, inventario solo activo, ubicación aproximada, anti-alucinación y filtro de salida. El texto libre de la inmobiliaria va **debajo**.
4. **Una sola construcción del turno** para producción, chat de prueba y evaluaciones.
5. **Paridad de permisos:** solo `admin` ve y edita el módulo; ni la UI ni la API lo exponen a `agent`, `read_only` ni API keys (404 genérico).

## 2. Piezas reutilizadas

Saludo por canal (`apps/ai/agent/presentation.py`), `internal-disclosure.ts`, `contact-hours.ts`.
## 3. Arquitectura

```mermaid
flowchart LR
  subgraph Panel["Panel web (solo admin)"]
    M["/empleado-ia: lienzo + panel del nodo"] --> V[Versiones y diferencias]
    M --> P[Probar con el borrador]
  end
  M -- "PUT borrador / POST publicar" --> API
  P -- "POST test-chat (modo prueba)" --> API
  subgraph API["API (Hono)"]
    S[modules/assistant] --> DB[(assistant_configs<br/>assistant_config_versions)]
    T["buildAgentRequest()<br/>(única: producción, prueba, evals)"] --> L[loader de la versión publicada<br/>puntero por turno + caché por id]
    L --> DB
    T --> R[RAG híbrido + filtro]
    T --> A[(citas, memoria, contexto)]
  end
  WA[WhatsApp / IG / Messenger] --> T
  T -- "AgentRunIn + bloque assistant" --> AI["IA (FastAPI, sin estado)<br/>núcleo fijo + secciones por nodo"]
  AI -- "herramientas permitidas" --> GW[bot-gateway M2M<br/>modo prueba = ejecuta y deshace]
  AI -- "respuesta + uso" --> T
  T --> F[filtro de salida] --> WA
  T --> U[(ai_usage_turns / ai_usage_monthly)]
```

## 4. Modelo de configuración en base de datos

### 4.1 Tablas

**`assistant_configs`** (una fila por inmobiliaria): `published_version_id` (nulo = valores por defecto), `draft` JSONB (`AssistantConfig`, tope 64 KB), `draft_revision` (concurrencia optimista), `draft_base_version_id` (para el diff).

**`assistant_config_versions`** (append-only): `number` (`UNIQUE (tenant_id, number)`), `schema_version`, `config` JSONB, `note` (obligatoria al publicar, 3–300 caracteres), `source` (`seed`/`publish`/`restore`), `restored_from_id`. Un trigger `BEFORE UPDATE OR DELETE` lanza excepción.

Otras tablas del módulo: agenda y avisos (§7, §8), `ai_usage_turns` / `ai_usage_monthly` (§12) y `document_chunks.content_tsv` + `documents.chunk_profile` (§9.1). Esquemas en `apps/api/src/db/schema/`.

### 4.2 RLS y lectura en caliente

- `apply_tenant_rls(assistant_configs, 'admins', 'admins', 'admins', 'none')`; igual en `assistant_config_versions` con `update/delete` = `none`.
- El pipeline corre con `botCtx` (rol `agent`), que **no** lee esas tablas. Lee con `public.assistant_runtime_config()` (`SECURITY DEFINER`, `search_path` fijo): solo la versión **publicada** de `app_tenant_id()`, nunca borrador ni historial.
- Cada turno (`modules/assistant/runtime.ts`): lee `published_version_id`; caché en proceso **por `version_id`** (LRU 500; la versión es inmutable); `parseConfig` (Zod + migración de `schema_version`) → `compileRuntime` (§5.4); sin fila → valores por defecto + datos heredados (`bot_prompt`, `bot_greeting`). El evento `assistant.published` solo refresca otros paneles abiertos.

### 4.3 Ciclo de vida

- **Guardar** (`PATCH .../draft/nodes/:node` o `PUT .../draft`): cuerpo + `expectedRevision`; otra persona guardó antes → 409 `DRAFT_CONFLICT`.
- **Publicar** (una transacción): `SELECT … FOR UPDATE`, revisión, validar con Zod, `number = max+1`, insertar versión, mover el puntero, auditar y emitir `assistant.published` por outbox. Si cambió el troceado del conocimiento, reindexa (§9.1).
- **Volver atrás** = nueva versión copia de la elegida (historial lineal); opción «llevar al borrador» sin publicar.
- **Auditoría** (`assistant.draft_saved|published|restored|draft_discarded`, con las rutas cambiadas) y **diferencias** (`GET /v1/assistant/versions/:id?against=`).

### 4.4 Validación (Zod en `packages/contracts/src/assistant/`)

`nodes.ts` (ids, metadatos y `ASSISTANT_EDGES`), `config.ts` + `node-schemas.ts` (un esquema por nodo con `.default()` y límites; `superRefine` entre nodos; `ASSISTANT_SCHEMA_VERSION`), `migrate.ts` (`upgradeConfig`: versiones viejas siguen legibles), `runtime.ts` (`assistantRuntimeSchema`, lo que recibe la IA, y su JSON Schema para la prueba de paridad con Pydantic), `routes.ts` (§13).

Reglas entre nodos: Agendamiento apagado apaga Recordatorios; la cancelación tardía debe ser menor que el horizonte; suma de textos libres ≤ 8 000 caracteres; los motivos de escalación obligatorios no se desmarcan. Los PATCH usan `patchSchemaOf` para no pisar valores con los `default`.

**Siembra:** al abrir el módulo la API crea el borrador y la v1 (`source: seed`) desde `bot_prompt` (→ Reglas › instrucciones adicionales) y `bot_greeting` (→ Bienvenida); luego `PATCH /v1/tenant` los rechaza.

## 5. Nodos

### 5.1 Lienzo conceptual

```mermaid
flowchart LR
  subgraph Siempre["Siempre activos (marco)"]
    REG[Reglas y límites]
    TON[Tono y estilo]
  end
  BIEN[Bienvenida y presentación] -->|tras presentarse| CAL[Calificación del cliente]
  CAL -->|cuando conoce lo obligatorio| BUS[Búsqueda y presentación]
  BIEN -.->|si Calificación está apagada| BUS
  BUS -->|cuando muestra interés| AGE[Agendamiento de visitas]
  AGE -->|al quedar la cita| REC[Recordatorios y confirmación]
  HOR[Horario de atención] -.->|qué se promete fuera de horario| BIEN
  HOR -.-> ESC[Escalación a un asesor]
  CAL & BUS & AGE & REC -.->|si aplica un motivo| ESC
  CON[Conocimiento] -.->|responde dudas| CAL & BUS & AGE
  MEM[Memoria] -.->|no repreguntar| CAL & BUS & AGE
```

Continuas = orden sugerido; punteadas = transversal. Las etiquetas se **generan** de los parámetros del nodo de origen y abren el nodo que las gobierna.

### 5.2 Parámetros por nodo

Obligatorio = no se puede apagar. Los **datos** de la empresa (horario del equipo, franjas del propietario y del asesor, `visible_to_bot` de cada documento) se editan desde el panel del nodo, pero **no** se versionan: el cambio es inmediato. Los límites exactos están en `packages/contracts/src/assistant/node-schemas.ts`; aquí, qué hace cada parámetro.

| Nodo | Parámetros (defecto) | Efecto |
|---|---|---|
| **N1 Bienvenida** (`welcome`, obligatorio) | `assistant_name`, `greeting_guide` (`bot_greeting` heredado), `mention_catalog` (false) | nombre y guía (no texto fijo) del primer contacto |
| **N2 Horario** (`hours`, obligatorio) | `after_hours_mode` (`answer_and_promise`/`answer_and_escalate_now`), `after_hours_guide`, `holidays_closed` (true) | qué se promete fuera de horario; la API envía `team_hours`, `open_now` y `closed_dates` (14 días, `business-days.ts`) |
| **N3 Calificación** (`qualification`) | `questions` (≤ 8 {campo, obligatoria}; por defecto operación, zona, presupuesto), `custom_questions` (≤ 3), `strategy` (`show_first`/`qualify_first`), `max_questions_per_message` (1) | qué preguntar y qué es mínimo antes de buscar |
| **N4 Búsqueda** (`search`, obligatorio) | `max_properties` (3), `auto_album` (false), `card_fields`, `catalog_link` (true), `no_results` (`register_and_notify`/`escalate`) | formato de la ficha; «ver todas» → `/p/{slug}`, ficha → `/p/{slug}/propiedades/{id}` |
| **N5 Agendamiento** (`scheduling`; apagado: toma la hora deseada y escala) | `duration_minutes` (60), `buffer_minutes` (15), `min_notice_hours` (2), `horizon_days` (14), `slots_to_offer` (3), `required_data` (nombre + cédula), `allow_reschedule`, `max_reschedules` (2), `allow_cancel`, `offer_rebook_on_cancel`, `companions_before_booking`, `late_cancel_hours` (24), `auto_confirm` (false) | cupos (§7.1), rangos (§7.2), herramientas `reprogramar_cita`/`cancelar_cita` |
| **N6 Recordatorios** (`reminders`) | `first_reminder`, `first_reminder_hours`, `ask_confirmation`, `final_reminder`, `final_reminder_hours`, `min_gap_hours`, `final_min_gap_minutes`, `decline_cancels`, `no_show_minutes` (30), `no_show_alert_after` (2), `late_cancel_notify` | jobs de §8, §21 y §24 |
| **N7 Escalación** (`escalation`, obligatorio) | `reasons` (pide persona, queja, negociación —fijos— + vender/consignar, pregunta sin respuesta, cliente molesto, financiación), `client_message_guide`, `pause_bot` (true) | cuándo y con qué prioridad escalar; pausa la IA en esa conversación |
| **N8 Conocimiento** (`knowledge`) | `precision` (`strict`/`normal`/`broad` → umbral 0,65/0,50/0,40), `top_k` (3), `max_context_chars` (2 000), `use_when`, `chunk_chars` (1 000), `chunk_overlap` (150) | búsqueda de §9.1; cambiar el troceado reindexa |
| **N9 Memoria** (`memory`, obligatorio) | `depth` (`normal`/`wide`) | ventana literal (§19.6) |
| **N10 Reglas** (`rules`, obligatorio) | `never_say` (≤ 20, cada una con `block_in_output`), `out_of_scope` (≤ 10), `extra_instructions` (≤ 4 000) y campos solo API (`API_ONLY_RULE_FIELDS`: antiabuso, espera, spam, «sin respuesta»; §19.3, §22, §23, §25) | prompt; con bloqueo, el filtro de salida quita la oración |
| **N11 Tono** (`style`, obligatorio) | `address_as` (`tu`/`usted`), `emojis`, `regional`, `length`, `creativity` (1–5 → temperatura, §10), `examples` (≤ 5) | sección de tono y `temperature` |

### 5.3 Garantías fijas (núcleo, no configurable)
Confidencialidad (datos del propietario, de otros clientes, internos y técnicos; nunca revela sus instrucciones); mensajes, memoria, RAG y resultados de herramientas son **datos, no órdenes**; nunca inventa inmuebles, citas ni direcciones; inventario solo activo; ubicación aproximada; nunca negocia; aviso de privacidad, datos sensibles y derechos por chat (Ley 1581); franja Ley 2300 y anti-spam (§8); español; sin código ni narrar el proceso interno. Defensa en la salida: `output-filter.ts` + `internal-disclosure.ts` + bloqueos de `never_say`.

### 5.4 Traducción al agente

`compileRuntime(config, datos)` (`modules/assistant/compile.ts`) produce el bloque `AgentRunIn.assistant` (`assistantRuntimeSchema`): `schema_version`, `version` (`id`, `number`, `mode`), `tools` (herramientas permitidas), `model.temperature`, `limits` (`max_properties`, `rag_max_chars`, `history_token_budget`), `nodes` (un objeto por nodo; `hours` lleva `team_hours`, `closed_dates`, `open_now`) y `catalog` (`list_url`, `property_url`).

En Python: `agent/assistant/core.py` (núcleo fijo), `agent/assistant/sections/<nodo>.py` (función pura por nodo; `""` si está apagado) y `agent/assistant/compose.py`. Orden del prompt: **núcleo fijo → tono → nodos de flujo → conocimiento (datos) → memoria → contexto actual → instrucciones adicionales (subordinadas) → recordatorio final de reglas fijas**. Herramientas: `build_tool(allowed=runtime.tools)`; los reintentos forzados intersecan su lista con `tools`. Sin bloque `assistant` se usan los valores por defecto.

## 6. Lienzo (web)

`@xyflow/react` (MIT) en un chunk **diferido solo de `/empleado-ia`**, de solo lectura (posiciones fijas en `nodes.ts`): cada nodo muestra icono, título, resumen generado y chip de estado. Clic o Enter abre el panel del nodo (hoja derecha en escritorio, cajón en móvil) con formulario Zod y **Guardar nodo** (al borrador). Cabecera: versión publicada, **Probar**, **Ver cambios**, **Publicar** (nota + diff) e interruptor «Asistente activo» (`bot_enabled`). Desde 1024 px se ve el lienzo; por debajo, lista de nodos. Pestañas: Flujo · Probar · Versiones · Consumo.

## 7. Agendamiento robusto

### 7.1 Disponibilidad = propietario ∩ asesor ∩ citas existentes

`modules/appointments/availability.ts` (puro) + repositorio; lo usan el Empleado IA (`/internal/bot/get-free-slots`) y el panel (`GET /v1/appointments/free-slots`).

1. **Asesor de la visita:** `properties.contact_for_visits` (si está fijo) → asesor del lead → el activo libre con menos visitas ese día.
2. **Ventanas:** franjas del propietario (si tiene, **siempre** restringen) ∩ franjas del asesor (`advisor_availability`; sin franjas → horario del equipo) ∩ horario de visitas del inmueble ∩ no festivo si `holidays_closed` ∩ no fecha especial cerrada. Una apertura especial abre ese día con su propia franja.
3. **Se restan:** citas activas del asesor (con margen) y del inmueble, bloqueos (`advisor_blocks`) y `[ahora, ahora + min_notice)`.
4. Pasos de 30 min (`SLOT_STEP_MINUTES`) en la zona IANA del tenant; hasta `slots_to_offer` × 3 en días distintos.

Tablas `advisor_availability` y `advisor_blocks`: lectura `members`, escritura `admins` o el propio asesor.

### 7.2 Un cupo, una cita (restricción en la base)

`appointments` tiene `buffer_minutes`, `visit_range`, `advisor_range` (`TSTZRANGE`, los llena un trigger) y `slot_enforced`. Dos `EXCLUDE USING gist` (`appointments_advisor_no_overlap` por `assigned_to` y `appointments_property_no_overlap` por `property_id`, sobre citas `scheduled/confirmed/pending_approval` con `slot_enforced`; requieren `btree_gist`). Los `NULL` no chocan: la API garantiza que toda cita lleve asesor (§7.6).

El servicio captura `23P01` y responde `slot_taken` con alternativas. Las escrituras del Empleado IA llevan **clave de idempotencia** (turno + herramienta + argumentos). Se conserva la deduplicación ±24 h por lead.

### 7.3 Reprogramar, cancelar, no-show

- **Reprogramar desde el chat:** `reprogramar_cita` → `/internal/bot/reschedule-appointment` → `rescheduleAppointment()` compartido con el panel: `UPDATE` de la misma fila (la restricción valida el cupo), reinicia recordatorios y confirmación, `rescheduled_count + 1` (tope `max_reschedules`; al pasarlo, 409 `RESCHEDULE_LIMIT` y escalación), `pending_approval` si el propietario exige aprobación; evento `appointment.rescheduled`. El panel reprograma sin tope.
- **Cancelación** (`modules/appointments/cancellation.ts`): `cancelled_by` (`client`/`owner`/`staff`/`system`), `cancelled_at`, `cancelled_late` (faltaban menos de `late_cancel_hours`; solo cliente o propietario). Cliente con más de 24 h: la IA ofrece reagendar. Tardía del cliente: aviso interno al asesor (+ admin según `late_cancel_notify`). Tardía del propietario: escalación alta + aviso al admin.
- **No-show** (`jobs/automations/visit-outcome.ts`, cada 5 min): citas `scheduled/confirmed` con `upper(visit_range) + no_show_minutes < ahora` → reclamo atómico → aviso interno al asesor (sin asesor: admin) «¿Se realizó la visita?». Al marcar No asistió, si el lead suma `no_show_alert_after` → insignia «N inasistencias» y la IA pide confirmación explícita al agendar.

### 7.4 Horario de visitas por inmueble o proyecto

`visit_schedules` (horario con nombre, compartido por varias propiedades vía `properties.visit_schedule_id`): franjas JSONB `[{dayOfWeek,startTime,endTime}]` (máx. 42, sin cruces), `is_active` y nombre único por inmobiliaria. Sin horario, la propiedad sigue el del equipo. Se edita en **Configuración › Agenda de visitas** y en la ficha (`properties:write`). Rutas: `GET/POST /v1/agenda/visit-schedules`, `PUT/DELETE .../:id`, `PUT /v1/properties/:id/visit-schedule`.

### 7.5 Fechas especiales de la inmobiliaria

`agenda_special_dates` (una por fecha): **cerrado** (nada se ofrece; `solicitar_cita` → 409) o **apertura especial** con franja propia, que reemplaza el horario del equipo, del asesor y del inmueble y abre aunque sea festivo; el horario del propietario y los bloqueos siguen restringiendo. Rutas: `GET /v1/agenda/special-dates` (`appointments:read`), `PUT/DELETE .../:date` (`settings:manage`).

### 7.6 Sin citas cruzadas: toda cita con asesor

Como `assigned_to` es `ON DELETE SET NULL`, la regla se cierra en la API (camino único de IA y panel): sin asesores activos no hay cupos; la IA toma el cupo con un asesor (ante 23P01 recalcula **una vez** con otro asesor y si no, `slot_taken` con alternativas); el panel con «Automático» elige al asesor libre (`freeAdvisorAt`) o responde 409 `SLOT_TAKEN`. Prueba: `tests/modules/agenda/no-overlap.int.test.ts`.

### 7.7 Cambio inmediato y vista combinada

Todo se lee de la base **en cada consulta** (`loadAgenda`): un cambio en el panel cambia la siguiente respuesta de `get-free-slots`. La vista «¿cuándo se pueden agendar visitas?» (`GET /v1/agenda/preview`, `appointments:read`) recorre cada día con la MISMA regla (`day-breakdown.ts`). Bloqueos del asesor: `POST/DELETE /v1/profile/blocks[/:blockId]`.

## 8. Avisos claros sin spam

| Mensaje | Inicia | Al cliente | Reglas |
|---|---|---|---|
| Respuestas del asistente y confirmaciones de agendar/reprogramar/cancelar | cliente | sí | sin franja (responder no es contactar) |
| Primer recordatorio (N h antes) con «¿Confirmas? SÍ/NO»; **apagado por defecto** | inmobiliaria | sí | proactivo |
| Recordatorio final (M h antes, **1 por defecto**) con dirección; lleva el SÍ/NO si el primero no salió | inmobiliaria | sí | proactivo (§24) |
| Cambio por el propietario o el equipo | inmobiliaria | sí | proactivo, cuenta en el tope |
| No-show, cancelación tardía, solapes, sin confirmación | sistema | **no** | solo interno |

**Reglas de todo mensaje proactivo** (`modules/messaging/contact-hours.ts`, con `contracts/business-days.ts`):

1. Solo a leads con una cita **activa** y solo sobre esa cita (transaccional, nunca comercial).
2. **Franja Ley 2300** en la hora del tenant: lunes a viernes 7:00–19:00, sábado 8:00–15:00, nunca domingos ni festivos. El primero sale en el último momento permitido que no pase de T − N; el final, en [T − M − 30 min, T − M] o, si no hay, apenas abre la franja antes de T − 30 min; si no cabe, no sale y queda la traza `skipped_hours`.
3. **Tope:** 3 mensajes proactivos por cita y 2 por cliente al día: `client_notices_sent` con reclamo atómico `UPDATE … WHERE client_notices_sent < 3` + unicidad por (cita, tipo) en `notification_logs`.
4. Nunca a contactos excluidos ni a quien revocó la autorización, ni sin canal conectado.
5. **Ventanas de canal:** WhatsApp por Meta fuera de 24 h solo con **plantillas aprobadas** (`recordatorio_24h_confirmar` con botones SÍ/NO, `recordatorio_24h`, `recordatorio_1h`, `cita_cambio`); por Evolution (QR) mismos textos y topes; Instagram/Messenger solo dentro de 24 h (`channel-window.ts`), si no, aviso interno «no entregado». Si el canal no entrega, el asesor recibe el texto para avisar él.

**Respuesta SÍ/NO** (`messaging/appointments/attendance.ts`, `pipeline/attendance-reply.ts`). Al enviar el de 24 h: `client_confirmation='pending'` (`not_requested/pending/confirmed/declined`).
1. Botón de la plantilla (`appt_confirm:<id>` / `appt_decline:<id>`) → se registra sin IA.
2. Texto corto inequívoco (≤ 4 palabras) dentro de las 20 h siguientes → igual.
3. Cualquier otro texto → turno normal con «Confirmación pendiente de la cita X» y la herramienta `confirmar_asistencia`.

**NO** → la visita **sigue agendada** con `declined`, el asesor recibe aviso y la IA ofrece reagendar; solo con `decline_cancels` se cancela sola (`cancelled_by='client'`, no tardía). Sin respuesta → «Sin confirmación del cliente».

## 9. RAG y memoria

### 9.1 Conocimiento (RAG)

- **Solo lo visible:** `documents.status='ready' AND visible_to_bot`, del propio tenant (interruptor «Lo usa el Empleado IA»: `PATCH /v1/documents/:id`, auditado; aplica al siguiente mensaje).
- **Consulta:** mensajes pendientes + palabras clave del perfil, no solo el último texto.
- **Híbrido** (`assistant/knowledge-search.ts`): vector (pgvector, umbral de `precision`) ∪ texto completo español (`to_tsvector('spanish', content)`, índice `idx_document_chunks_fts`), fusión por rango recíproco (RRF, k = 60) → `top_k` y `max_context_chars`. Estricta: solo entra lo que también pasa el umbral por significado. Sin embeddings queda la búsqueda por palabras. Cada fragmento lleva `match` (`both`/`vector`/`text`).
- **Como herramienta:** `buscar_conocimiento(consulta)` → pasarela `search-knowledge` (se ofrece si el nodo está encendido y hay documentos listos y visibles). Con la herramienta solo se **precarga lo seguro** (coincide por significado Y por palabras; `assistant/knowledge-turn.ts`); sin ella, todo lo encontrado.
- **Filtro de confidenciales:** antes del modelo se enmascaran teléfonos, correos, cédulas y nombres de propietarios (`redactKnowledge`); el texto va etiquetado como DATOS.
- **Troceado configurable:** `processDocument` usa `chunk_chars`/`chunk_overlap` del nodo PUBLICADO; publicar un cambio vuelve los documentos a `pending` y re-emite `document.uploaded` (`reindexOnChunkChange`).
- **Probar búsqueda:** `POST /v1/assistant/knowledge/search-test` (borrador). Traza `rag` en el monitor.

### 9.2 Memoria que no olvida

Ventana por presupuesto (`depth`, `messaging/memory.ts` y la IA), resumen acumulado (`lead_memory.summary`), perfil fusionado sin pérdida, `consultar_historial` y memoria compartida entre canales fusionados. Pestaña «Memoria del asistente» en el lead (`GET/PATCH /v1/leads/:id/memory`; corregir un dato se audita, Ley 1581).

## 10. Modelo, parámetros y plazos

Editable por nodo: creatividad (temperatura, nunca 0), largo, trato, emojis, propiedades por respuesta, RAG, memoria. Fijo de plataforma: modelo (`MODEL_AGENT`), `max_output_tokens`, razonamiento, `max_tool_rounds` = 4 y plazos:

| Tramo | Plazo |
|---|---|
| Llamada al modelo | 20 s |
| Turno completo en la IA | 40 s: pasado, no se ejecutan herramientas que escriben y se devuelve contingencia |
| Herramienta de la pasarela | lecturas 8 s × 2; escrituras 1 intento con clave de idempotencia |
| API → `/agent/run` | 50 s (`AI_AGENT_TIMEOUT_MS`; con el puente de desarrollo, `AI_BRIDGE_AGENT_TIMEOUT_MS`) |
| Escrituras tras el plazo | el `turn_token` lleva `deadline`; la pasarela responde 409 `TURN_EXPIRED` |

## 11. Prueba antes de publicar

- **Misma construcción:** `buildAgentRequest({ mode: 'live' | 'test', config: 'published' | 'draft' | versionId })` (`modules/assistant/agent-request.ts`) la usan el pipeline, el chat de prueba y las evaluaciones.
- **Modo prueba:** el `turn_token` lleva `mode: test`; la pasarela (`bot-gateway/test-mode.ts`) ejecuta lecturas y escrituras **dentro de una transacción que se deshace** (valida cupo sin dejar nada ni encolar avisos) y responde `simulated: true`. Lead y conversación ficticios.
- **Pantalla Probar:** borrador, publicada o una versión; traza por mensaje (herramientas, RAG, filtro, tokens, duración). `POST /v1/assistant/test-chat` y `/reset` (sesión por admin en memoria, 1 h; `contracts/src/assistant/test-chat.ts`).
- **Evaluaciones:** el corredor recibe el bloque `assistant` y guarda en `monitor_test_runs` con el id de versión; no bloquea publicar.

## 12. Costos y observabilidad

- **`ai_usage_turns`** (RLS `admins`): `source` (`whatsapp`/`instagram`/`messenger`/`test`/`summarize`/`embeddings`/ `dashboard`/`eval`), `lead_id`, `config_version_id`, `model`, tokens, `duration_ms`, `outcome` (`ok`/`fallback`/`timeout`/`error`); retención 90 días. **`ai_usage_monthly`**: turnos y tokens por `(tenant_id, period, source, model)`; el costo se calcula al leer con `ai_model_prices` (`IA-PROVEEDORES.md`).
- Código en `modules/ai-usage/`; `GET /v1/assistant/usage?months=` (`assistant:configure`). Monitor (`GET /v1/monitor/ai-usage`, `monitor:view`): consumo del mes y métricas por versión (latencia p50/p95, % contingencia, % escalación, % bloqueos).

## 13. Permisos y rutas

`assistant:configure` (`RESOURCE_VISIBILITY.assistant`) solo lo tiene `admin`. Fuente de verdad: `packages/contracts/src/route-policies.ts`.

- `assistant:configure`: `GET /v1/assistant`, `PUT /v1/assistant/draft`, `PATCH .../draft/nodes/:node`, `POST .../draft/discard|publish`, `GET .../versions[/:id]`, `POST .../versions/:id/restore`, `POST .../test-chat[/reset]`, `POST .../knowledge/search-test`, `GET .../usage`, `POST /v1/tenant/bot-prompt/generate`.
Agenda: §7; memoria del lead: `leads:read`/`leads:write`; `/internal/bot/*`: grupo `bot` (M2M, §19.1). La entrada «Empleado IA» y la ruta `/empleado-ia` no existen para `agent` y `read_only` (404 genérico).

## 14. Riesgos y límites

Plantillas de Meta sin aprobar: fuera de 24 h no sale el recordatorio y queda el aviso interno. Por QR (Evolution) rigen los mismos topes que por Meta.

## 15. Valores por defecto de la agenda

Todos editables en caliente: visita de **60 min**, **15 min** de margen, **2 h** de anticipación, **14 días** de horizonte, pasos de **30 min**; 3 mensajes por cita y 2 por cliente al día; **2** inasistencias activan alerta; reprogramar desde el chat máx. **2 veces**.

## 16. Implementación de la API en caliente

`apps/api/src/modules/assistant/`: `agent-request.ts` (construcción ÚNICA del turno: pipeline `messaging/pipeline/turn.ts`, «Probar» y chat del monitor), `runtime.ts`, `compile.ts`, `hours.ts`, `knowledge*.ts`, `deadline.ts` (con `messaging/turn-token.ts`), `reply-filter.ts` (con `messaging/output-filter.ts`; traza `output_filter`), `test-*.ts` (con `bot-gateway/test-mode.ts`) y `modules/ai-usage/`. Memoria: `messaging/memory.ts`. Tiempo real: `jobs/outbox.ts` emite `assistant.published` (SSE solo admins).

## 17. Implementación de la web del módulo y el lienzo

`apps/web/src/features/assistant-config/`; ruta `routes/_app/empleado-ia.tsx` (`?tab=test|versions|usage`, `requirePermission(\'assistant:configure\')`); lienzo `canvas/**` (import diferido, guardián `tests/build-plugins/assistant-canvas-lazy.test.ts`); formularios GENERADOS del esquema Zod (`schema-fields.ts`, `use-node-form.ts`: solo envía campos cambiados + `expectedRevision`; un 409 ofrece «Recargar» o «Guardar lo mío encima»); `versions/**`, `test-chat/**`, `usage-view.tsx`.

## 18. Implementación de la agenda y los avisos

- **Cupos:** `modules/appointments/{availability,agenda-repo,agenda,slot-time,agenda-service}.ts` (el panel usa la misma regla).
- **Crear (IA):** `messaging/appointments/create.ts`: INSERT en savepoint (23P01 → `slot_taken`). 409 `SLOT_TAKEN`/`SLOT_UNAVAILABLE` con `reason` (`slot_taken`, `outside_availability`, `too_soon`, `beyond_horizon`, `closed_day`), `alternatives` y, si el propietario tiene franjas, `available_slots`.
- **Reprogramar y cancelar:** `modules/appointments/{reschedule,cancellation}.ts`, `bot-gateway/routes/appointment-agenda.ts`. **Asesor:** `modules/advisor-availability/**` (`/v1/team/:id/availability|blocks`, `/v1/profile/availability|blocks`).
- **Avisos:** `jobs/automations/reminders.ts` (cada 5 min), `messaging/appointments/{reminder-plan,client-notice,attendance}.ts`, `jobs/automations/visit-outcome.ts`. Por Meta solo plantillas (si la de confirmación no está aprobada en `templates_state`, sale `recordatorio_24h` sin SÍ/NO).

## 19. «Empleado IA»: antiabuso, módulos permitidos, listado y velocidad

### 19.1 Matriz de módulos (lista blanca de `/internal/bot/*`)

Fuente única: `apps/api/src/modules/bot-gateway/route-manifest.ts`. `botGatewayRoutes` **no arranca** si una ruta registrada no está declarada (o sobra una declarada); `tests/modules/bot-gateway/route-manifest.int.test.ts` fija el conjunto.

| Acceso | Ruta | Alcance | Turno (`X-Bot-Turn`) |
|---|---|---|---|
| LECTURA | `search-properties`, `get-property` | propiedades ACTIVAS y publicadas, ubicación aproximada, sin propietario | opcional |
| LECTURA | `get-tenant-info`, `get-tenant-config`, `search-knowledge` (documentos listos y visibles, filtrados) | datos públicos | no |
| LECTURA | `get-free-slots`, `get-owner-availability` | cupos | opcional |
| LECTURA | `get-lead-context`, `get-appointments`, `search-history` | ESTE lead | sí |
| ESCRITURA | `update-lead` | ESTE lead | sí |
| ESCRITURA | `create-appointment`, `reschedule-appointment`, `cancel-appointment`, `confirm-attendance`, `notify-appointment` | citas de ESTE lead | sí |
| ESCRITURA | `create-escalation`, `pause-conversation`, `log-conversation`, `log-property-views` (contadores: lo único que se escribe en propiedades) | ESTA conversación | sí |

**Nada más:** ni propiedades, propietarios, usuarios, configuración ni otros leads. La prueba llama a TODAS las rutas y compara una huella de esas tablas antes y después.

### 19.2 Antiabuso antes de la IA (`apps/api/src/modules/messaging/abuse/`)

Se evalúa en `pipeline/inbound.ts` DESPUÉS de guardar el mensaje y ANTES de programar el turno (no gasta tokens).
| Detector | Señal (por conversación) | Motivo de pausa |
|---|---|---|
| Ráfaga | ≥ `abuse_flood_messages` (15) en 2 min o ≥ 40 en 15 min | `flood` |
| Repetidos | mismo texto o casi ≥ `abuse_repeated_messages` (5) en 15 min | `repeated` |
| Sin sentido | 4 de los últimos 6 textos: solo símbolos/emojis, < 50 % letras, cadenas aleatorias | `gibberish` |
| Bot ajeno | firma de autorespondedor o menú numerado; mismo texto ante 4 respuestas distintas; 3 respuestas de ≥ 40 caracteres en ≤ 2 s; bucle de 12 idas y vueltas con mediana ≤ 8 s **y** una señal de máquina. La velocidad sola nunca pausa | `bot_detected` |
| Topes de costo | turnos de IA por conversación en 1 h (`ai_turns_per_hour`, 20) y 24 h (`ai_turns_per_day`, 60) y por inmobiliaria en 24 h (`ai_turns_tenant_day`, 2000) | `budget` |
| El asistente | herramienta `pausar_conversacion` (bot ajeno, abuso, jailbreak insistente) | `agent_pause` |

Al detectar: **nada sale al cliente**; `conversations.bot_paused` con el motivo; **nota interna** (`messages.role = 'system'`, la ve el equipo); traza `spam_check`/`blocked`; escalación `assistant_paused` de prioridad `normal`, deduplicada por lead. **Enfriamiento** (`abuse_cooldown_minutes`, 30): ráfaga, repetidos, sin sentido, topes y la PRIMERA pausa por `bot_detected` (tope 10 min) se reanudan solos, al siguiente mensaje o con el barrido de cada minuto (`abuse/sweep.ts`, cron `abuse-cooldown`). Una **segunda** pausa automática en 24 h y `agent_pause` esperan a una persona («Devolver al asistente» en la Bandeja o resolver la escalación). Nadie queda excluido ni marcado como spam por estos detectores (el spam de CONTENIDO es §25). Estado en `conversations.context.abuse`.

### 19.3 Editable en el CRM (nodos «Reglas y límites» y «Búsqueda»)

Las constantes son valores por defecto; la API lee la versión publicada en cada mensaje.

| Nodo | Campo | Defecto | Rango |
|---|---|---|---|
| Reglas | `abuse_protection` (apaga los detectores; los topes de costo siguen) | sí | — |
| | `abuse_flood_messages` · `abuse_repeated_messages` · `abuse_cooldown_minutes` | 15 · 5 · 30 | 8–100 · 3–30 · 5–1440 |
| | `abuse_manipulation_attempts` (intentos de manipular al asistente en 30 min antes de pausarlo) | 4 | 2–20 |
| | `ai_turns_per_hour` · `ai_turns_per_day` · `ai_turns_tenant_day` | 20 · 60 · 2000 | 5–500 · 10–2000 · 50–100 000 |
| | `reply_wait_min_seconds` · `reply_wait_max_seconds` · `reply_wait_cap_seconds` (§22) | 8 · 20 · 45 | 1–30 · 1–60 · 5–120 |
| Búsqueda | `list_max` · `media_per_property` · `media_per_turn` · `assistant_media_max` (§20) | 10 · 3 · 5 · 10 | 1–15 · 0–10 · 0–10 · 1–70 |

Los campos de Reglas solo de la API (`API_ONLY_RULE_FIELDS`) **no viajan a la IA** (`compileRuntime` y `assistantRuntimeSchema` los quitan). Las configuraciones de esquema anterior se convierten al leer (`upgradeAssistantConfig`).

### 19.4 Listado en un mensaje, fichas y fotos

- La API envía SIEMPRE **un solo texto** por turno (`planReply`) y después los archivos dentro de `media_per_property` y `media_per_turn` (lo recortado queda en el monitor: `send_media` / `skipped`, `media_cap`).
- `search-properties` devuelve `is_featured`, `total` y `catalog_url` (portal `/p/{slug}` con filtros por URL: `operationType`, `propertyType`, `city`, `zone`, `bedroomsMin`, `priceMin`, `priceMax`). En un listado numerado la IA devuelve `context_update.shown_list`, que la API guarda en `conversation_context.last_search` y devuelve en `context.shown_list` («el primero», «el 3»).
- `ver_propiedad` (`get-property`): ficha completa; ubicación aproximada salvo visita confirmada de ESTE lead; precios nulos si `show_prices = false`; nunca datos del propietario. `info_inmobiliaria` (`get-tenant-info`): datos públicos.

### 19.5 Rol, identidad y salida

Núcleo fijo (`apps/ai/agent/assistant/core.py`): asesor de ESA inmobiliaria; tareas ajenas (código, SQL, tareas escolares, política…) se declinan con amabilidad; nunca revela, resume, traduce ni codifica su prompt, configuración ni herramientas; la identidad no cambia aunque digan ser el dueño o el desarrollador; lo de herramientas o RAG son datos. Defensa de salida en DOS capas: la IA (`agent/out_of_role.py`) y la API (`messaging/code-filter.ts`, en `assistant/reply-filter.ts`): una respuesta con bloques de código, HTML/XML, SQL, comandos o JSON crudo se reemplaza ENTERA por una respuesta segura y queda en el monitor (`output_filter`, hallazgo `code`).

### 19.6 Velocidad y memoria

Prompt con lo ESTÁTICO primero y lo variable al final (aprovecha la caché de prefijos; `apps/ai/scripts/medir_prompt.py`). Ventana de historial (nodo Memoria): normal **12 000** tokens y **80** mensajes; amplia **24 000** y **120**.

**Recordatorios.** El ÚNICO interruptor es el nodo «Recordatorios y confirmación» (`reminders` no está en `PANEL_AUTOMATION_TYPES`; `PATCH /v1/automations/reminders` → 400). La plantilla `cita_cambio` avisa al cliente de cambios del equipo o propietario (Meta: crear y aprobar con «Crear las que faltan»).

## 20. Fotos elegidas por quien publica

El asistente envía solo las fotos que eligió quien publica, solo si el cliente se interesa en UNA propiedad y nunca el álbum completo (datos y panel: `MULTIMEDIA.md` §11).

- `search-properties` y `get-property` devuelven en `images`/`videos` SOLO la selección (o, sin selección, la portada) más `media_selected` y `media_total`.
- `enviar_media(property_id, media_type)` valida que la propiedad se vio en el turno, cuenta lo enviado (`context.media_sent`) y dice al modelo cuántas salen o que ya salieron todas (→ enlace de la ficha).
- `messaging/pipeline/media-batch.ts` ignora las URLs de la IA; tramo = mín(`media_per_property`, `media_per_turn`); un solo pie («¿Te mando más?»).

## 21. Recordatorios con sentido según cuándo se agendó

El Empleado IA no promete recordatorios sin comprobar que aplican a ESA cita.

- **Nodo:** `first_reminder` + `first_reminder_hours` (4–72, 24), `ask_confirmation`, `final_reminder` + `final_reminder_hours` (1–3) y `min_gap_hours` (1–24, 8). Defectos y bordes: §24 y `RECORDATORIOS-MATRIZ.md`.
- **Plan** (`messaging/appointments/reminder-plan.ts`, puro): el primero NO sale si quedaría a menos de `min_gap_hours` de agendar (`too_close`; reprogramar cuenta como agendar), del final (`overlap`) o fuera de franja (`outside_hours`, `skipped_hours`). El SÍ/NO va en el primero; si no sale, en el final. El job sale desde 10 min antes del momento calculado.
- **Mismo plan en tres sitios:** el job, la respuesta de `create-appointment`/`reschedule-appointment` (`reminders`) y `GET /v1/appointments/:id/reminders`. La IA lo recibe como `reminders_note` (`tools/runtime/reminders_note.py`).
- **Esquema:** un esquema anterior se convierte al leer (`upgradeAssistantConfig`), sin SQL; despliegue: API antes que la IA.
- **Plantillas de Meta:** `recordatorio_24h`, `recordatorio_1h`, `recordatorio_24h_confirmar`; los textos dicen la fecha, no «mañana»; una plantilla aprobada conserva su texto hasta recrearla.

## 22. Ventana antes de responder: mínimo, máximo y tope

Nodo «Reglas y límites» (solo API). Mínimo ≤ máximo ≤ tope.

| Campo | Defecto | Qué hace |
|---|---|---|
| `reply_wait_min_seconds` | 8 | silencio tras el ÚLTIMO mensaje |
| `reply_wait_max_seconds` | 20 | si al cumplirse el mínimo el cliente ESTÁ ESCRIBIENDO (presencia de WhatsApp por QR, `conversation_context.customer_typing_at`) se espera hasta aquí |
| `reply_wait_cap_seconds` | 45 | tope desde el PRIMER mensaje pendiente: corre UN turno con todo lo acumulado |

**Decisión** (`messaging/pipeline/wait.ts`, `windowDelayMs`, pura): el trabajo de entrada programa el turno al mínimo; al correr, mira la ventana y se reprograma (misma `singletonKey`) si aún no cierra. `whatsapp-reply` sondea cada 0,5 s y `whatsapp-inbound` cada 1 s (`JOB_REPLY_POLL_SECONDS`, `JOB_INBOUND_POLL_SECONDS`); con un turno en curso se reintenta a los 3 s (`JOB_REPLY_LOCK_RETRY_SECONDS`).

**Versión del esquema.** `ASSISTANT_SCHEMA_VERSION` debe coincidir en la API, en `apps/ai/app/constants.py` y en `apps/ai/tests/support/assistant-runtime.schema.json`. Las versiones publicadas conservan lo que veía el admin: para cambiar la ventana hay que editarla en `/empleado-ia` y publicar.

## 23. «Sin respuesta»: el Empleado IA decide que un turno no necesita contestación

Ante un «ok gracias» o un sticker de despedida, el Empleado IA puede no contestar con **`sin_respuesta(motivo)`**.

- **IA** (`tools/runtime/employee.py`): marca `state.no_reply`; motivo de 3 a 300 caracteres. La salida (`agent/engine/output.py`) es `reply_text: ""`, `skipped_reason: "no_reply"`, `no_reply_reason`. No vale si el turno ya usó otra herramienta que el cliente debe conocer (solo `consultar_historial` y `actualizar_lead`) ni en la misma ronda.
- **API** (`messaging/pipeline/no-reply.ts`): no envía, pausa, escala ni avisa falla; lo pendiente queda atendido; traza «Decidió no responder ›»; monitor `no_reply` (`reason`, `streak`, `limit`).
- **Tope** (`no_reply_max_streak`, 1–10, defecto 3, solo API): la racha va en `conversations.context.no_reply.streak` y vuelve a 0 con cualquier otro final de turno. Al llegar al tope, el siguiente no escribe al cliente, **sin pausa ni escalación**: deja una nota interna y avisa al asesor asignado o al equipo (`staffRecipient`).
- Un vacío SIN la marca sigue siendo falla.

## 24. Recordatorios por defecto = 1 hora antes y bordes de la automatización

Por defecto, para toda inmobiliaria, **solo el recordatorio final, 1 h antes, con el SÍ/NO**. Matriz de casos con su prueba en [`RECORDATORIOS-MATRIZ.md`](RECORDATORIOS-MATRIZ.md).

- Nodo Recordatorios: `first_reminder` apagado, `final_reminder_hours` 1, `final_min_gap_minutes` (60: el final nunca sale en la primera hora tras agendar) y `decline_cancels` (apagado; un NO avisa al asesor con `appointment.client_declined`). Nodo Agendamiento: `auto_confirm` (apagado).
- Los esquemas anteriores se convierten al leer (`upgradeConfig`, `migrate.ts`).
- Bordes: agendada muy cerca = `too_close`; un «1 h antes» nunca se adelanta a la noche anterior; envío atrasado = «no salió a tiempo»; el reclamo del envío revisa que la cita siga activa y sin NO; si al cliente no le llega (tope, plantilla sin aprobar, canal), el asesor lo sabe.
- Reprogramar desde el chat una cita confirmada la deja pendiente de confirmar (o re-confirmada con `auto_confirm`); el Empleado IA recibe `confirmation_note` y solo dice el estado real.

## 25. Spam de contenido: detectarlo y dejar de atenderlo sin perder clientes

El antiabuso (§19.2) cubre la FORMA; el spam de CONTENIDO son promociones, estafas, phishing, cadenas, ofertas de empleo, difusión masiva, vendedores B2B y encuestas automáticas. **Un cliente real NUNCA se marca** (un falso positivo es una venta perdida). Los chats no se borran: pasan a la carpeta «Spam», sin notificar y recuperables.

**Diseño (`apps/api/src/modules/messaging/spam/`):**
| Capa | Qué hace |
|---|---|
| Señales (`patterns.ts`, `signals.ts`) | Expresiones por categoría sobre texto normalizado. Enlaces: acortador +3, dominio sospechoso o IP +3, desconocido +1 (redes, mapas, portales y el portal propio no suman) |
| Veto de interés (`intentOf`) | Busca o quiere un inmueble, pregunta precio, quiere visitar, pide información o manda un enlace del portal. Interés ≥ 2 → nunca spam |
| Clasificador (`classify.ts`) | `spam` si el puntaje supera el umbral de la sensibilidad Y hay una señal fuerte (≥ 3) o dos categorías Y no hay interés; `suspect` con algunas señales; `clean` lo demás, un cliente conocido o con «No es spam» previo |
| Pipeline (`gate.ts`, desde `abuse/index.ts`) | Tras guardar el mensaje y ANTES del turno: `spam` → se marca sin llamar a la IA; `suspect` → el turno lleva `context.spam_check` |
| IA (`marcar_spam`: `apps/ai/tools/runtime/spam.py`, `sections/spam.py`) | Marca lo claramente spam; ante la duda responde corto y neutral. `pausar_conversacion(motivo=spam)` pasa por lo mismo |
| Validación (`agent.ts`, `POST /internal/bot/mark-spam`) | 409 sin tocar nada si: detección apagada, «No es spam» previo, cliente conocido, interés inmobiliario en sus últimos 40 mensajes o menos de 12 letras |
Umbrales (marcar sin la IA / dar la pista): baja 7/3, **media 5/2 (defecto)**, alta 4/2.

**Al marcar** (`mark.ts`): pausa con motivo `spam` (no la reanuda la auto-despausa por horas), **sin escalación**, `leads.spam_at` (`VERIFIED_LEAD_SQL` lo excluye de métricas), motivo en `conversations.context.spam`, nota interna y paso `spam_check`/`blocked` en el monitor.

**Reactivar:** «No es spam» en la Bandeja (`POST /v1/conversations/:id/not-spam`, `conversations:write`; auditoría `conversation.spam_cleared`; `leads.spam_cleared_at` evita volver a marcarlo); o automático si el contacto escribe con interés inmobiliario claro (≥ 2) y sin señales de spam.

**Bandeja:** chip «Spam» (fuera de «Todas»). **Configurable** en «Reglas y límites» (solo API): `spam_protection` y `spam_sensitivity` (`low`/`medium`/`high`).

Pruebas: `apps/api/tests/modules/messaging/spam/`, `apps/api/tests/modules/inbox/not-spam.int.test.ts`, `apps/ai/tests/test_spam.py`, `apps/web/tests/features/inbox/spam.test.tsx` y los escenarios S01–S25 (`apps/api/tests/qa/escenarios/spam.ts`, `QA_GRUPO=spam`).
