# Servicio de IA (`apps/ai`) — contratos

> Fuente de verdad para la API TypeScript (`apps/api`). Dos lados:
> **A. API que expone el servicio de IA** (la API TS la llama) y
> **B. Bot-gateway que implementa la API TS** (el servicio de IA la llama desde sus herramientas).

## 0. Principios

- El servicio de IA es **interno, sin estado, sin base de datos y sin proveedores de WhatsApp**. Todo el contexto de una conversación llega en la petición; todo efecto (lead, cita, escalación, aviso) se hace llamando al bot-gateway.
- Envoltorio de respuesta en ambos sentidos: `{ "success": true, "data": … }` o `{ "success": false, "error": { "code": "…", "message": "…", "details"?: … } }`.
- Fechas ISO 8601 con zona horaria. Dinero numérico en la moneda del tenant. Mensajes de usuario en español.

---

## A. API del servicio de IA

Base: `AI_SERVICE_URL` (Docker: `http://ai:4200`). Todas las rutas salvo `/health` exigen `X-Internal-Token: <AI_INTERNAL_TOKEN>` (comparación en tiempo constante). Rutas en `apps/ai/app/routes/`.

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/health` | Salud y proveedores configurados (sin token, sin secretos) |
| POST | `/agent/run` | Ejecuta un turno del agente |
| POST | `/memory/summarize` | Resumen acumulado + perfil de UN lead (A.11) |
| POST | `/media/transcribe` · `/media/describe` · `/media/document` · `/media/to-jpeg` | Voz, imagen, documento y WebP→JPEG |
| POST | `/moderation/listing` | Texto y cifras de un anuncio → `ok \| review \| block` con motivos |
| POST | `/extract-property` · `/generate-bot-prompt` | Texto libre → campos de propiedad; datos del negocio → instrucciones |
| POST | `/embeddings` · `/chunk` | Vectores de 1536 dimensiones; fragmentos para RAG |
| POST | `/dashboard/sql` · `/dashboard/answer` | Chat del dashboard (text-to-SQL de solo lectura y respuesta breve) |
| POST | `/inbox/suggest-reply` · `/voice/summary` | Ayudas al equipo |
| POST | `/automations/followup` · `/automations/survey-reply` | Seguimiento único de un cliente frío e interpretación de la encuesta (`RECORDATORIOS-MATRIZ.md` §7) |
| POST | `/copilot/run` · `/copilot/web-answer` | Copiloto del equipo (`COPILOTO.md`) |
| POST | `/images/analyze` · `/images/generate` · `/images/contact-sheet` | Edición de imágenes (`MULTIMEDIA.md`) |

No existen `/docs`, `/openapi.json` ni endpoints de webhook/cron.

### Códigos de error comunes

| HTTP | `error.code` | Cuándo |
|---|---|---|
| 401 | `UNAUTHORIZED` | Falta o es inválido `X-Internal-Token` |
| 422 | `VALIDATION_ERROR` | Cuerpo inválido (`details: [{path, message}]`) |
| 422 | `INVALID_BASE64` / `INVALID_MEDIA_SIZE` | Multimedia ilegible, vacía o > 25 MB |
| 422 | `EXTRACTION_FAILED` | `/extract-property`: la IA no devolvió JSON válido |
| 503 | `AI_NOT_CONFIGURED` | Sin proveedor con clave (o, para agente y memoria, sin cadena `llm` ni `AI_PROVIDER` con clave, y sin `AI_FAKE_MODE`) |
| 503 | `GATEWAY_NOT_CONFIGURED` | `/agent/run` sin `API_INTERNAL_URL`/`API_SERVICE_KEY` |
| 502 | `AI_UPSTREAM_ERROR` | Falló el proveedor (la API puede reintentar o degradar) |

### A.1 `GET /health`
`{ success, data: { status, service, version, ai_configured, fake_mode, provider, integrations, models, providers, chain } }`. `chain` es la cadena por entorno (`proveedor:modelo`) usada cuando la petición no trae `llm` (A.2c); `ai_configured=false` si está vacía y no hay `AI_FAKE_MODE` ni puente. Nunca se devuelven claves.

### A.2 `POST /agent/run`

Ejecuta **un turno**: recibe todo el contexto y devuelve el texto a enviar, la media y los cambios de contexto a persistir. La API (no este servicio) guarda mensajes, envía por el canal (texto primero, luego la media), aplica buffer/dedup/locks y persiste `context_update`.

**Request**

```jsonc
{
  "tenant": { "id": "uuid", "name": "Inmobiliaria Horizonte", "slug": "horizonte",
              "bot_prompt": "texto | null",   // sin `assistant_config`: instrucciones adicionales (tope 4000)
              "public_catalog_url": "https://…/p/horizonte | null",
              "currency": "COP", "timezone": "America/Bogota" },
  "lead": { "id": "uuid|null", "name": "…", "phone": "+57…|null", "status": "…", "score": 0,
            "preferences": {}, "tags": [] } | null,
  "conversation": {
    "id": "uuid|null", "bot_paused": false,
    "first_contact": null,            // opcional: null = se deduce
    "privacy_notice_sent": false,     // opcional: la API acaba de enviar el aviso (no se repite ni se saluda)
    "messages": [ { "role": "user|assistant|system", "content": "…", "created_at": "ISO" } ]
                                      // ventana reciente de ESTE lead; se recorta por HISTORY_TOKEN_BUDGET,
                                      // HISTORY_MAX_MESSAGES y HISTORY_MESSAGE_MAX_CHARS (app/constants.py)
  },
  "memory": { "summary": "texto | null", "profile": { … }, "summarized_through": "ISO | null",
              "messages_total": 52, "messages_not_in_window": 0 },   // opcional: tabla lead_memory
  "channel": { "type": "whatsapp|instagram|messenger", "has_phone": true, "handle": "@usuario|null" },
                                      // opcional (sin él = WhatsApp)
  "turn_token": "bt1.…",              // credencial firmada del turno; se reenvía en X-Bot-Turn, NUNCA se muestra al modelo
  "context": {
    "shown_property_ids": ["uuid"],
    "shown_properties": [ { "id": "uuid", "title": "…", "price": 0, "address": "…", "zone": "…", "city": "…", "available": true } ],
                                      // `available`: estado ACTUAL (false = inactiva, vendida, arrendada o borrada)
    "unavailable_property_ids": ["uuid"],
    "media_sent": ["<property_id>:i|v:<huella>"]   // archivos ya enviados (ASISTENTE-CONFIGURABLE §20)
  },
  "appointments": [ { "id": "uuid", "scheduled_at": "ISO", "status": "scheduled|confirmed|pending_approval|…",
                      "property_id": "uuid|null", "property_title": "…|null", "property_available": true,
                      "client_confirmation": "not_requested|pending|confirmed|declined", "rescheduled_count": 0 } ],
                                      // citas del lead (fuente de verdad anti-alucinación)
  "rag_context": "texto | null",      // se trunca a RAG_MAX_CHARS
  "inbound": { "text": "mensaje del cliente", "media_descriptions": ["…"],   // al menos uno no vacío
               "sender_name": "…|null", "phone": "+57…|null" },
  "now": "2026-11-06T10:00:00-05:00",
  "tenant_profile": { … },            // opcional (A.2b)
  "assistant_config": { … },          // opcional (A.2b; también se acepta como `assistant`)
  "llm": { "chain": [ … ] } | null    // opcional (A.2c); null u omitido = entorno
}
```

Si el último mensaje de `conversation.messages` es el propio `inbound.text` se descarta. Campos desconocidos se ignoran; los de disponibilidad son opcionales (sin ellos todo lo mostrado se asume disponible).

**Propiedades no disponibles.** Solo `status = 'active'` se ofrece. Con `available:false` / `unavailable_property_ids` el agente las lista como «YA NO DISPONIBLES»; `solicitar_cita`, `consultar_disponibilidad` y `enviar_media` responden `error_code: "PROPERTY_NOT_AVAILABLE"` sin llamar a la pasarela; un 409 `PROPERTY_NOT_AVAILABLE` de la pasarela la marca para el resto del turno. Una cita con `property_available:false` no se confirma ni se recuerda.

**Memoria sin pérdida** (cuatro capas, todas de UN lead):

1. **Perfil** (`memory.profile`, devuelto fusionado en `memory_update.profile`): `name`, `operation_type`, `budget_min/max`, `currency`, `city`, `zones[]`, `property_types[]`, `bedrooms_min`, `bathrooms_min`, `urgency`, `dates[]`, `objections[]`, `other_facts[]`, `viewed_properties[]`, `discarded_properties[]`, `unavailable_properties[]`. Fusión sin pérdida: un escalar solo se reemplaza si llega con valor; las listas se unen sin duplicados (tope 30).
2. **Resumen acumulado** (`memory.summary`): lo anterior a la ventana; lo regenera `/memory/summarize`.
3. **Ventana reciente** (`conversation.messages`): los mensajes más nuevos del lead (todas sus conversaciones), por presupuesto de tokens según el nodo Memoria.
4. **`consultar_historial`**: búsqueda literal y paginada sobre TODOS los mensajes del lead (B.11).

El prompt incluye **MEMORIA DE ESTE CLIENTE** y reglas de confidencialidad/anti-inyección.

**Response 200**

```jsonc
{ "success": true, "data": {
  "reply_text": "texto listo para enviar",
  "media": [ { "property_id": "uuid", "urls": ["https://…"], "type": "image|video" } ],   // ya excluye lo enviado
  "actions_performed": ["lead_updated", "appointment_created", "appointment_cancelled",
                        "escalation_created", "escalation_updated", "media_queued"],
  "escalated": false,
  "context_update": { "shown_property_ids": ["uuid"], "shown_properties": [ … ], "media_sent": ["…"] },
  "memory_update": { "profile": { … } },          // perfil completo YA fusionado: la API lo persiste tal cual
  "usage": { "tokens_in": 0, "tokens_out": 0, "tokens_thought": 0, "tokens_cached": 0, "model": "…",
             "rounds": 2, "tool_calls": 1, "duration_ms": 1830, "deadline_hit": false,
             "provider": "deepseek", "attempts": [ … ] },   // A.2c
  "tool_trace": [ { "name": "buscar_propiedades", "args": {}, "success": true, "duration_ms": 120, "summary": "…" } ],
  "skipped_reason": null,   // "bot_paused" | "no_reply" | "model_unavailable" | "deadline_exceeded" | null
  "no_reply_reason": null,
  "fallback": false,        // true: TODOS los proveedores fallaron o plazo vencido; reply_text = contingencia
  "warnings": [],           // avisos de configuración
  "security": null,         // A.2a
  "assistant_version": { "id": "uuid", "number": 7, "mode": "published" } | null
} }
```

Reglas para la API:

1. `conversation.bot_paused=true` → `reply_text:""`, `skipped_reason:"bot_paused"`: no enviar nada. `skipped_reason:"no_reply"` (herramienta `sin_respuesta`) → no enviar, NO pausar, NO escalar, no contarlo como falla.
2. Enviar `reply_text`; después, por cada `media[]`, el álbum (sin caption). Antes, la API descarta la media de toda propiedad que ya no esté `active` (monitor: `send_media`, `blocked`, `reason: property_not_available`).
3. Persistir `context_update` tal cual (`media_sent` evita reenviar fotos).
4. `fallback=true` no cuenta como respuesta normal. El servicio nunca devuelve texto técnico al cliente.
5. Un fallo del modelo NO es un error HTTP: primero se prueba el siguiente proveedor (A.2c) y, si todos fallan, 200 con `fallback:true` y la contingencia `FALLBACK_DOWN` (la API crea la escalación). 502/503 solo para fallos del servicio o de configuración.
6. Las herramientas usan la pasarela (sección B) con `X-Tenant-Id = tenant.id`. Si la pasarela falla, el modelo ve errores genéricos (sin excepciones, rutas ni códigos HTTP); los de negocio (409 con `available_slots`, `PROPERTY_NOT_AVAILABLE`…) se conservan. `tool_trace` guarda el detalle.
7. **Plazos:** cada llamada al modelo 20 s y el turno 40 s (`AGENT_CALL_TIMEOUT_SECONDS` / `AGENT_TURN_DEADLINE_SECONDS`). Pasado el plazo no se ejecuta NINGUNA herramienta y se responde `fallback:true`, `skipped_reason:"deadline_exceeded"`, `usage.deadline_hit:true`. La API abandona a los 50 s; la protección definitiva es el `deadline` del `turn_token` (409 `TURN_EXPIRED`).
8. **Modelo:** temperatura de la configuración (creatividad 1–5 → 0,6/0,7/0,8/0,9/1,0; nunca 0 con Gemini 3; sin bloque, 0,8), `max_output_tokens` 4096 y razonamiento `low` en `gemini-3*` (si lo rechaza con 400, se reintenta sin él).

Reintentos forzados: como máximo UNO por turno, con `mode=ANY` sobre las herramientas del caso **intersecadas con las habilitadas**, cuando (a) el cliente intenta negociar precio y no se escaló, (b) pide una visita sin cita real y con Agendamiento encendido, (c) pide búsqueda y no se llamó ninguna herramienta, o (d) la respuesta era solo código. (b) y (c) no se disparan si el mensaje pide datos de otras personas o internos.

### A.2a Seguridad del turno: `security`

`AgentRunOut.security` (ausente/`null` = nada que anotar): `{ "injection_attempt": true, "kinds": ["prompt_extraction"], "sources": ["text"], "output_blocked": null }`.

- **Detección** (`agent/injection.py`): `override_rules`, `role_change`, `prompt_extraction`, `false_authority`, `private_data`, `data_tampering` y `encoded`; en español, inglés y spanglish. `sources`: `text`, `audio`, `image` o `document`.
- **Motor:** añade un aviso de seguridad al MENSAJE DEL TURNO (no al prompt fijo) y sigue el turno. Nunca registra el texto del cliente.
- **Filtro de salida** (`agent/leak_guard.py`): si la respuesta trae un título del prompt, el nombre de una herramienta o 9 palabras seguidas del núcleo fijo, se reemplaza COMPLETA por la respuesta de identidad; `output_blocked` = `prompt_heading | tool_name | prompt_copy` y `actions_performed` incluye `prompt_leak_blocked`.
- **API:** paso `prompt_injection` en el monitor y, si el cliente insiste, pausa con nota interna (`messaging/abuse/manipulation.ts`).

### A.2b Asistente configurable por nodos: `tenant_profile` y `assistant_config`

Fuente de verdad: `packages/contracts/src/assistant/` (`assistantRuntimeSchema`) y `ASISTENTE-CONFIGURABLE.md` §5 (bloque y campos por nodo). El servicio replica en Pydantic solo lo que usa (`apps/ai/app/assistant_schemas.py`) y es **tolerante**: ignora campos desconocidos, ajusta números fuera de rango, valida cada nodo por separado (un nodo ilegible usa sus valores por defecto) y ante un bloque entero ilegible lo ignora; todo queda en `warnings`, nunca un 422.

```jsonc
"tenant_profile": {                    // todo opcional; manda sobre `tenant`
  "name": "…", "greeting": "…",        // saludo = GUÍA del primer contacto
  "working_hours": { "start": "08:00", "end": "18:00", "days": [1,2,3,4,5,6] },   // 0=domingo
  "timezone": "America/Bogota", "catalog_url": "https://…/p/horizonte",
  "privacy_policy_url": "https://…/privacidad" },   // solo http/https
"assistant_config": {                  // lo compila la API (compileRuntime)
  "schema_version": 5,
  "version": { "id": "uuid", "number": 7, "mode": "published|draft|version|test" },
  "tools": ["buscar_propiedades", "…"],   // opcional: solo RESTRINGE lo que permiten los nodos
  "model": { "temperature": 0.8 },
  "limits": { "max_properties": 3, "rag_max_chars": 2000, "history_token_budget": 12000, "history_max_messages": 80 },
  "catalog": { "list_url": "https://…/p/horizonte", "property_url": "https://…/p/horizonte/propiedades/{id}" },
  "nodes": { "welcome": {}, "hours": {}, "qualification": {}, "search": {}, "scheduling": {}, "reminders": {},
             "escalation": {}, "knowledge": {}, "memory": {}, "rules": {}, "style": {} }
}
```

- **Prompt por capas** (`agent/assistant/`): núcleo fijo → tono → nodos de flujo → conocimiento → memoria → contexto actual → instrucciones adicionales (**subordinadas**, delimitadas y neutralizadas) → recordatorio final de reglas fijas. Sin bloque se usan los valores por defecto y `tenant.bot_prompt` como instrucciones adicionales.
- **Obligatorios** (no se apagan): welcome, hours, search, escalation, memory, rules, style. **Siempre disponibles:** `actualizar_lead`, `crear_escalacion`, `consultar_historial`. Con Agendamiento apagado no existen `consultar_disponibilidad`/`solicitar_cita`/`cancelar_cita` y el asistente toma la hora deseada y escala.
- **Horario:** si llega `open_now` manda ese dato; si no, se calcula con `team_hours` (o `tenant_profile.working_hours`) y `closed_dates` en la zona del tenant. Fuera de horario nunca promete «en breve».
- **Límites del texto libre** (`app/constants.py`): instrucciones 4000, saludo 600, guías 300, cada ítem 120, ejemplos 300; suma ≤ 8000 (se recortan las instrucciones adicionales y se avisa en `warnings`).

Herramientas del modelo: `buscar_propiedades`, `ver_propiedad`, `info_inmobiliaria`, `actualizar_lead`, `crear_escalacion`, `consultar_disponibilidad`, `solicitar_cita`, `reprogramar_cita`, `cancelar_cita`, `confirmar_asistencia`, `enviar_media`, `buscar_conocimiento`, `pausar_conversacion`, `sin_respuesta`, `marcar_spam` y **`consultar_historial`** (`texto?`, `rol?`, `desde?`/`hasta?`, `pagina?`; 10 por página). Sus argumentos NO incluyen lead ni conversación: el alcance lo pone la API con `X-Bot-Turn`. Todo resultado pasa por `redact_for_model` (§E). Tras `crear_escalacion` el modelo debe despedirse diciendo que un asesor le escribe.

### A.2c Proveedores del modelo y cadena de respaldo

El agente y la memoria pueden responder con **DeepSeek, OpenAI, Anthropic o Gemini**. Si un proveedor no responde, el MISMO turno sigue con el siguiente; si fallan todos, la contingencia de la regla 5.

**Request: `llm`** (opcional; null u omitido = entorno)

```jsonc
"llm": { "chain": [                            // 1 a 4 eslabones, en orden de prioridad
  { "provider": "deepseek" | "openai" | "anthropic" | "gemini",
    "model": "deepseek-flash",                 // lo decide cada eslabón (se ignora MODEL_AGENT)
    "api_key": "…",                            // nunca se registra ni se devuelve
    "base_url": null } ] }                     // opcional, SOLO https; null = la oficial
```

- En `/agent/run` un `llm` ilegible **no tumba el turno**: se ignora, se usa el entorno y `warnings` lo avisa. En `/memory/summarize` es 422.
- Con `llm` no hacen falta claves en el entorno. `AI_FAKE_MODE=true` gana siempre; una cadena `llm` gana al puente.
- **Seguridad:** `base_url` recibe la clave en la cabecera; solo debe poder fijarla un administrador de la plataforma (SSRF y fuga de clave).

**Response:** `usage.provider` es el que dio la respuesta final; `usage.attempts` trae un elemento por proveedor probado: `{provider, model, ok, error, rounds, tokens_in, tokens_out, tokens_thought, tokens_cached}`; los tokens de `usage` son la SUMA. `error`: `auth`, `rate_limit` (429; 402 de DeepSeek y 400 de Anthropic por saldo), `server`, `timeout`, `connection` o `bad_request`. Cualquier código pasa al siguiente eslabón.

**Reglas de la cadena** (`agent/providers/chain.py`): (1) **pegajosa por turno:** las rondas siguientes y los reintentos forzados empiezan por el que respondió; el turno siguiente vuelve al primero. (2) **Plazo repartido:** el turno sigue en 40 s; un eslabón que no es el último usa como mucho 20 s y deja al resto al menos 15 s; en la memoria, 50 s en total y 30 s por eslabón. (3) Lo ya hecho se conserva: el historial pasa al siguiente proveedor traducido a su formato. (4) Un cliente HTTP por (proveedor, URL base, huella SHA-256 de la clave).

| Proveedor | Adaptador | Notas |
|---|---|---|
| `deepseek` | `openai_compat.py` | Forzar herramienta va con `thinking: disabled`; lo demás con `reasoning_effort: low` |
| `openai` | `openai_compat.py` | `max_completion_tokens`; razonamiento sin `temperature`; si rechaza un parámetro (400), se reintenta sin él |
| `anthropic` | `anthropic.py` (Messages API) | `system` con `cache_control`, **sin `temperature`**, `output_config.effort: low`; bloques `thinking` intactos |
| `gemini` | `GeminiLLM` (google-genai) | razonamiento `low` en `gemini-3*` |

**Por entorno** (sin `llm`): `AI_PROVIDER` (`gemini` · `deepseek` · `openai` · `anthropic` · `bridge`) con su clave (`GOOGLE_API_KEY`, `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) y `MODEL_AGENT`. Respaldo opcional `AI_FALLBACK`: lista separada por comas de `proveedor` o `proveedor:modelo`; los sin clave se omiten. Fotos, extracción y tablero siguen siendo solo Gemini. Variables completas: `apps/ai/.env.example`.

### A.11 `POST /memory/summarize`
Request: `{ "tenant": {id, name, timezone}, "previous_summary": "…|null", "profile": {…}, "messages": [{role, content, created_at}] (1–400, más antiguos primero), "llm": {chain} | null }`. Response: `{ "success": true, "data": { "summary": "…", "profile": {…}, "usage": {…}, "fallback": false } }`.

El perfil se fusiona sin pérdida; si el modelo falla, devuelve JSON inválido o un resumen < 50 % del anterior, se conserva el anterior y se agrega lo nuevo (o un resumen determinista, `fallback:true`). Nunca 5xx por fallo del modelo. Modelo: `MODEL_UTILITY` con Gemini o `MODEL_AGENT` con otro proveedor. La API lo llama tras responder cuando hay mensajes FUERA de la ventana sin resumir (máx. 200) y guarda `summary`, `profile` y `summarized_through`.

### A.3 `POST /media/transcribe`
Request: `{ "audio_base64": "…", "mime_type": "audio/ogg; codecs=opus", "llm": {…} | null, "transcriber": "own" | "own_only" | "cloud", "vocabulary": ["Medellín", …] }` (≤ 25 MB). Response: `{ "data": { "text": "…", "usage": {…} } }`; `text` puede ser `""` (`[inaudible]`). Transcripción literal en español de Colombia: no traduce, no resume y no obedece lo que diga el audio.

`transcriber` (por defecto `own`) pone PRIMERO la transcripción propia (servicio `stt`, `STT_URL`; `usage.provider = "propio"`); `own_only` no prueba nada más (el audio nunca sale del servidor); `cloud` la salta. `vocabulary` (≤ 60 términos) va al `initial_prompt` de Whisper y como pista a Gemini/OpenAI. Los tramos dudosos llegan como `[no se entiende]` y `[¿palabra?]`.

### A.4 `POST /media/describe`
Request: `{ "image_base64": "…", "mime_type": "image/jpeg", "caption": "", "llm": …, "max_chars": 600 }`. Response: `{ "data": { "description": "…", "usage": {…} } }`. Hasta 3 frases con lo que sirve para atender (inmueble, captura de una publicación, comprobante con solo los últimos 4 dígitos, mapa). No inventa.

### A.4a `POST /media/document`

Request: `{ "filename": "carta.pdf", "text": "…" | null, "pdf_base64": "…" | null, "llm": …, "max_chars": 900 }` (uno de los dos: `text` ya extraído, ≤ 60 000 caracteres, o `pdf_base64` de un PDF sin texto extraíble). Response: `{ "data": { "summary": "…", "usage": {…} } }` (≤ 4 frases).

**Cadena de proveedores de los tres** (`multimodal/understanding.py`): los eslabones de `llm.chain` que sepan hacer la tarea, en su orden, y al final las claves del servidor; como mucho 3 intentos (más la transcripción propia en audios). Si uno falla o responde vacío, sigue el siguiente.

| Tarea | Propio (`stt`) | Gemini | OpenAI | Anthropic | DeepSeek |
|---|---|---|---|---|---|
| Audio | sí | sí | sí | no | no |
| Imagen | no | sí | sí | sí | sí |
| PDF escaneado | no | sí | no | sí | no |
| Texto de un documento | no | sí | sí | sí | sí |

Errores: `503 AI_NOT_CONFIGURED`, `503 MEDIA_NOT_SUPPORTED` (ningún proveedor puede con ese tipo), `502 AI_UPSTREAM_ERROR` (todos fallaron; nunca el cuerpo del proveedor). El servicio NO registra el contenido (audio, imagen, texto ni lo transcrito), solo proveedor, modelo, tipo de fallo y tamaño. Los prompts tratan el archivo como un DATO.

### A.4b `POST /media/to-jpeg`
Request: `{ "image_base64": "…", "max_side": 1440, "quality": 82 }` (≤ 25 MB). Response: `{ "data": { "jpeg_base64": "…", "width", "height", "size_bytes" } }`. Primer cuadro si es animada, EXIF aplicado, transparencia sobre blanco, sin metadatos, ≤ 40 MP de entrada y ≤ 8 MB de salida. Ilegible → 422 `INVALID_IMAGE`. No necesita clave de IA (Pillow). La API lo usa para mandar a Instagram las fotos WebP (`integrations/meta-messaging/jpeg.ts`).

### A.5 `POST /extract-property` y A.6 `POST /generate-bot-prompt`
`/extract-property`: `{ "text" }` (1–10 000 car.) → campos de propiedad (null si no se hallan); 422 `EXTRACTION_FAILED`. `/generate-bot-prompt`: `{ "text" (≤ 15 000), "tenant_name" }` → `{ bot_prompt, chars }`, sin nombres de herramientas y ≤ `BOT_PROMPT_MAX_CHARS`.

### A.7 `POST /embeddings` y A.8 `POST /chunk`
`/embeddings`: `{ "texts": [..] (1–128), "task": "document|query" }` → `{ vectors, dimensions: 1536, provider, model }`. `EMBEDDING_PROVIDER=auto` usa OpenAI (`text-embedding-3-small`) si hay `OPENAI_API_KEY`, si no Gemini (`gemini-embedding-001`, normalizado L2); siempre 1536 dimensiones (`vector(1536)`). **Cambiar de proveedor exige reindexar.** `/chunk`: `{ "text", "max_chars" (200–4000), "overlap" (0–1000) }` → `{ count, chunks: [{index, text, chars}] }`; sin IA.

### A.9 `POST /dashboard/sql` y A.10 `POST /dashboard/answer`
`/dashboard/sql`: `{ question, schema, timezone, now, tenant_name }` → `{ sql: "SELECT … | null", explanation }`. La API envía la lista blanca del rol `app_report` (`modules/dashboard/schema-description.ts`); el modelo NO filtra por `tenant_id` (lo hace RLS); la API valida (una sentencia SELECT/WITH, sin comentarios ni funciones de sistema, solo tablas de la lista) y ejecuta con `runReportQuery` (READ ONLY, timeout, máx. 100 filas). `/dashboard/answer`: `{ question, sql, columns, rows (≤ 100), row_count, timezone }` → `{ answer }`. Modelo: `MODEL_UTILITY`.

### A.11b `POST /inbox/suggest-reply` y `POST /voice/summary`

Ayudas al EQUIPO (`app/assist_schemas.py`, `agent/assist/`), con la cadena de la memoria (`llm`).

- `/inbox/suggest-reply`: entra `tenant`, `now`, `advisor_name`, `channel`, `lead` (sin teléfono), `memory_summary`, `profile`, `properties`, `appointments` y `messages` (máx. 40). Sale `{text, gaps[≤3], fallback, error, usage}`: un BORRADOR para el asesor (la API nunca lo envía); `gaps` = lo que el cliente pidió y no está en los datos. Los enlaces fuera de `properties[].url` se cambian por «(enlace no disponible)».
- `/voice/summary`: entra `tenant`, `speaker` (team|client), `transcript` (≤ 12 000), `seconds`. Sale `{lines[1–3], todos[≤5], fallback, error, usage}`.

### Modo simulado (`AI_FAKE_MODE=true`)
Respuestas deterministas sin proveedor: `/agent/run` saluda, escala si el texto contiene humano/asesor/queja/descuento/negociar/vender/consignar, o busca propiedades reales (vía la pasarela); las utilidades devuelven valores fijos y `/embeddings` vectores deterministas. `model` = `"fake"`.

---

## B. Bot-gateway (lo implementa `apps/api`, lo consume el servicio de IA)

Base: `{API_INTERNAL_URL}/internal/bot/<slug>` (Docker: `http://api:4100/internal/bot/<slug>`). La lista blanca de rutas y su alcance están en `apps/api/src/modules/bot-gateway/route-manifest.ts` (ver `ASISTENTE-CONFIGURABLE.md` §19.1).

**Cabeceras en TODAS las llamadas:** `Authorization: Bearer <API_SERVICE_KEY>` (credencial M2M), `X-Tenant-Id` y `Content-Type: application/json`.

**Reglas comunes**

- La API fija el tenant/RLS con `X-Tenant-Id`; el `tenant_id` del cuerpo/consulta **debe coincidir** (si no, `403`).
- Códigos: `200/201` éxito · `400/422` validación · `401` clave inválida · `403` tenant no coincide · `404` recurso inexistente en ese tenant · `409` conflicto de negocio · `429` rate limit · `5xx`.
- **Reintentos del cliente:** 3 (0,5 / 1 / 2 s) **solo** ante error de red/timeout o `5xx`, nunca ante `4xx`; timeout 15 s. Por eso `create-appointment` y `create-escalation` son idempotentes. El cuerpo de errores 4xx se conserva íntegro (p. ej. `available_slots`). El cliente **omite** campos vacíos (nunca `""`).
- **Plazo y modo del turno** (en el `turn_token`): `deadline` (epoch ms; la API deja de esperar a `/agent/run`, `AI_AGENT_TIMEOUT_MS`, 50 s): pasado, toda **escritura** responde `409 TURN_EXPIRED` antes de tocar nada; las lecturas siguen. `mode: "test"`: cada ruta se ejecuta DE VERDAD dentro de una transacción que **se deshace**, con lead y conversación ficticios; la respuesta lleva `"simulated": true`; `notify-appointment` ni se ejecuta.

### B.1 `POST search-properties`

Request: `{ "tenant_id", "filters"?: { "property_type"?: "house|apartment|land|commercial|office|warehouse", "operation_type"?: "sale|rent", "price_min"?, "price_max"?, "bedrooms_min"?, "city"?, "zone"?, "text"?: 1–120 }, "limit"?: 1–20 (def. 5), "offset"?: 0 }`. Response 200: `{ data: { properties: [ { id, title, property_type, operation_type, price, rent_price, currency, address, location_precision, location_label, city, zone, bedrooms, bathrooms, total_area, parking_spots, amenities, images, videos, property_code, admin_fee, is_featured } ], total, has_more, catalog_url } }`.

- **Ubicación aproximada:** con `location_precision = "approximate"` (por defecto) `address` llega `null` salvo que el lead del turno tenga una visita **confirmada** a esa propiedad; `location_label` = «zona, ciudad».
- Solo `status = 'active'` (sin caché); búsqueda sin acentos y consciente de `rent_price`.
- `filters.text`: número, conjunto o nombre; cada palabra debe estar en `search_text` (título, descripción, zona, ciudad y código; nunca la dirección).
- Las imágenes son solo las elegidas por quien publica o, sin selección, la portada (§B.15).

### B.3 `POST update-lead`

**Turno obligatorio** (sin `X-Bot-Turn` → 403). Actúa SIEMPRE sobre el lead del turno: no crea leads por teléfono; `phone`/`lead_id` del cuerpo, si vienen, deben ser los del turno (si no, 404).

```jsonc
{ "tenant_id": "uuid", "phone"?: "+57…", "lead_id"?: "uuid", "contact_phone"?: "300 123 4567",
  "name"?: string, "email"?: string,
  "preferences"?: { "property_type"?: string[], "operation_type"?: "sale|rent", "budget_min"?: number, "budget_max"?: number,
                    "bedrooms_min"?: int, "zones"?: string[], "city"?: string, "urgency"?: "low|medium|high" },
  "status"?: "new|qualified|contacted|interested|negotiating",
  "close_suggestion"?: { "status": "won|lost", "reason"?: string /* ≤500 */ },
  "notes"?: string,        // se AÑADE a las notas del lead (prefijo «Asistente:»)
  "score"?, "tags"?, "conversation_summary"?, "properties_viewed"?,
  "signals"?: ("financing" | "visit_request")[] }
```

- `contact_phone` (7–25 car.): teléfono que el cliente dio para que lo llamen. En Instagram/Messenger pasa a `leads.phone`; en WhatsApp queda como nota «Otro teléfono de contacto».
- `preferences` se **fusiona**. `signals` deja una fila en `lead_signals` y alimenta la alerta de cliente caliente (`AVISOS-AL-EQUIPO.md`); valor desconocido → 400.
- **Cierres:** el asistente NUNCA pone `won`/`lost`. `close_suggestion` (o `status` `won|lost`, convertido en sugerencia) crea o reemplaza la sugerencia pendiente (`lead_close_suggestions`) y responde `close_suggestion: "pending_review"`; el equipo la confirma o descarta en `POST /v1/leads/:id/close-suggestion/confirm|dismiss`. Un lead ya cerrado por una persona no recibe sugerencias.

Response 200: `{ data: { lead_id, is_new, lead: { id, phone, name, status, score, preferences }, close_suggestion?: "pending_review" } }`.

### B.4 `POST log-property-views`
`{ tenant_id, lead_id, property_ids: uuid[1..50], source? }` → 201 `{ data: { count } }`. Tolera duplicados.

### B.5 `POST create-appointment`

Request: `{ tenant_id, lead_id, property_id?, advisor_id?, scheduled_at: ISO8601 con offset, notes?: string }` (la duración la impone el nodo Agendamiento). `scheduled_at` pasado → `400`. La hora debe ser un cupo libre (B.12) en la zona de la INMOBILIARIA. Asesor = `advisor_id` o `contact_for_visits` o el asesor libre. Si el propietario exige aprobación se crea `pending_approval`, si no `scheduled`. La base impide dos citas en el mismo cupo (`ASISTENTE-CONFIGURABLE.md` §7.2).

- **201** creada: `{ data: { appointment_id, pending_approval, appointment: { id, scheduled_at, duration_minutes, status, notes, lead, property, advisor }, reminders } }`.
- **200 dedup** (mismo lead + propiedad ±24 h, no cancelada): `{ data: { appointment_id, appointment, deduplicated: true, note } }`.
- **409 cupo:** `{ "success": false, "reason": "slot_taken|outside_availability|too_soon|beyond_horizon|closed_day", "error": { "code": "SLOT_TAKEN|SLOT_UNAVAILABLE" }, "alternatives": [ { "start", "end", "label" } ], "requires_approval": true, "available_slots": [ { "day", "day_of_week", "start", "end" } ] }`. `available_slots` solo si el propietario tiene franjas. El agente ofrece SOLO `alternatives`.
- **409 `PROPERTY_NOT_AVAILABLE`:** se evalúa ANTES de la dedup y no se crea nada. 404: propiedad inexistente o de otro tenant.

Tras un 201 (no dedup) el servicio de IA llama a `notify-appointment` (B.10); la API hace todo el envío.

### B.6 `POST get-owner-availability`

Request: `{ tenant_id, property_id, lead_id? }`. Response 200: `{ data: { requires_approval: false } }` o `{ data: { requires_approval: true, owner_name, slots: [ { day, day_of_week, start, end } ] } }`. Si el propietario exige aprobación y `slots` sale vacío, la API registra una consulta (máx. 1 por propiedad y día, `availability_inquiries`) y avisa al asesor (plantilla `consulta_disponibilidad`); igual si `create-appointment` o `get-free-slots` no encuentran cupo. Propiedad no `active` → 409. Desde la IA se usa `get-free-slots`.

### B.7 `POST create-escalation`

Request: `{ tenant_id, lead_id?, conversation_id?, property_id?, reason: string (≥5), problem_category?, priority?: "normal|high|critical", origin?: "manual|automatic", reporter_name?, reason_detail? }`. El agente envía `reason` ∈ `user_request | complex_question | complaint | negotiation | timeout` (dedup por `(lead_id, reason)` con estado `open|in_progress`), `origin:"automatic"`, y `lead_id`/`conversation_id` **solo si existen**.

- **201:** `{ data: { escalation_id, ticket_number, escalation } }`; marca la conversación `escalated` y **notifica al asesor** (desde la API).
- **200 dedup:** `{ action: "updated", deduplicated: true, data: { escalation_id, ticket_number, history_count } }` (añade al `history` y sube la prioridad si corresponde). El agente lo trata como éxito.

### B.8 `GET get-appointments`
Query `tenant_id`, `lead_id?`, `status?`, `date_from?`, `date_to?` → `{ data: { appointments: [ { id, scheduled_at, status, notes, lead, property: {id, title, address, location_label, available} } ] } }` (máx. 50). `property.address` solo si la ubicación es exacta o ESA cita está `confirmed`. Con turno, solo las citas del lead.

### B.9 `PATCH cancel-appointment`
Request: `{ tenant_id, appointment_id, reason?, cancelled_by?: "client" }`. Efecto: `status='cancelled'`; la API **notifica** (plantilla `cita_cancelada`) al asesor y al propietario. **200** `{ data: { appointment_id, status: "cancelled", late, offer_rebook } }` (idempotente: `deduplicated: true`); **404**; **409** si está `completed`. La fila guarda `cancelled_by`, `cancelled_at` y `cancelled_late` (`ASISTENTE-CONFIGURABLE.md` §7.3).

### B.10 `POST notify-appointment`
Request: `{ tenant_id, appointment_id }`. La API envía por el canal del tenant el aviso al asesor (y, si la cita está `pending_approval`, la solicitud al propietario con botones) y/o correo. Response 200: `{ data: { whatsapp_sent, meta_whatsapp_sent?, email_sent, owner_notified?, property_available? } }`. Si la propiedad ya no está `active`, el asesor recibe su aviso pero el propietario NO. Idempotente por `appointment_id`; un fallo no deshace la cita.

### B.12 `POST get-free-slots`
Request: `{ tenant_id, property_id, lead_id?, date_from?: "YYYY-MM-DD", limit?: 1–15, at?: "AAAA-MM-DDTHH:MM[:SS][Z|±HH:MM]" }`. Response 200: `{ data: { timezone, duration_minutes, requires_approval, slots: [ { start, end, label } ], message? } }` (vacío = sin cupos → consulta al asesor como B.6). Con `at` (sin zona = hora de la inmobiliaria) verifica ESA hora con el mismo cálculo de `create-appointment`: la respuesta trae `requested: { start, label, available, reason?, message?, alternatives? }` en lugar de `slots`. 409 `PROPERTY_NOT_AVAILABLE`.

### B.13 `POST reschedule-appointment`
Request: `{ tenant_id, appointment_id?, scheduled_at, reason? }` (sin id: la próxima cita activa del lead del turno). 200: `{ data: { appointment_id, scheduled_at, previous_scheduled_at, status, pending_approval, rescheduled_count, max_reschedules } }`. 409 de cupo como B.5; 409 `RESCHEDULE_LIMIT` (`escalated: true`), `RESCHEDULE_DISABLED`, `INVALID_STATE`. La API avisa al asesor (y pide de nuevo la aprobación al propietario si la exige); la IA no llama `notify-appointment`.

### B.14 `POST confirm-attendance`
Request: `{ tenant_id, appointment_id?, response: "yes"|"no", note? }`. 200: `{ data: { appointment_id, recorded: "confirmed"|"declined", status, already, offer_rebook } }`. Con `no`, la cita sigue agendada salvo que `decline_cancels` esté encendido (`ASISTENTE-CONFIGURABLE.md` §8 y §24).

### B.11 `POST search-history` (historial del lead del turno)

`X-Bot-Turn` **obligatorio** (sin ella 403; manipulada o vencida 401; de otro tenant 403). Request (claves extra → 400): `{ tenant_id, query?: ≤200, role?: "user"|"assistant", date_from?, date_to?: "YYYY-MM-DD", page?: 1–100, page_size?: 1–20 (10) }`. **No acepta `lead_id`, `conversation_id` ni `phone`.** Response 200: `{ data: { messages: [{role, content, created_at}], page, page_size, total, has_more } }` con SOLO mensajes `user|assistant` de las conversaciones del lead del turno.

**Credencial del turno (`X-Bot-Turn`).** La API la firma (HMAC-SHA256 con clave derivada de `APP_ENCRYPTION_KEY`, que el servicio de IA no conoce; vida 15 min) con `{tenantId, leadId, conversationId, phone, exp, deadline, mode}`. Con ella TODO endpoint queda acotado a ese lead: otro lead → **404 genérico**. Sin turno, la clave de servicio funciona salvo en las rutas que lo exigen (`update-lead`, `search-history`…). Las claves API de inmobiliaria NO se aceptan en la pasarela.

### B.15 «Empleado IA» (`routes/employee.ts`)

- `POST get-property` (lectura): `{tenant_id, property_id | property_code}` → ficha completa (`id, property_code, title, description, property_type, operation_type, status, price, rent_price, admin_fee, currency, show_prices, city, zone, location_label, address, location_precision, bedrooms, bathrooms, parking_spots, storage_rooms, total_area, built_area, year_built, stratum, amenities, images, videos, photos_count, videos_count, url`). No activa → 409 `PROPERTY_NOT_AVAILABLE`; inexistente o de otro tenant → 404. Precios nulos con `show_prices=false`; dirección solo si es exacta o hay visita confirmada de ESTE lead; nunca datos del propietario. Si `property_code` no coincide exacto, se busca por palabras en título y referencia: una activa → su ficha; varias → `{property: null, matches, total}` (máx. 5).
- `POST get-tenant-info` (lectura): `{tenant_id}` → nombre, `headline`, `description`, ciudad, dirección, `working_hours`, `timezone`, `contact`, `social`, `catalog_url`, `show_prices`.
- `POST pause-conversation` (escritura, turno obligatorio): `{tenant_id, reason: bot_detected|abuse|jailbreak|gibberish|spam, detail (3–500)}` → pausa la conversación DEL TURNO (`agent_pause`), nota interna, escalación `assistant_paused` y traza `spam_check`; la IA termina con `skipped_reason: "bot_paused"`.
- `POST mark-spam` (`ASISTENTE-CONFIGURABLE.md` §25).

### B.16 `POST search-knowledge`
Request (claves extra → 400): `{ tenant_id, query: 2–500, precision?: "strict"|"normal"|"broad", top_k?: 1–8, max_context_chars?: 500–4000 }`. El modelo solo elige `query`; el servicio de IA pone el resto con el nodo Conocimiento del turno. Response 200: `{ data: { found, context: string|null, fragments: [{ document, content }] } }`: búsqueda HÍBRIDA sobre documentos `ready`, propios y visibles para el Empleado IA, con datos privados enmascarados. No exige turno.

---

## D. Proveedor puente `AI_PROVIDER=bridge` (SOLO desarrollo)

Sustituye al proveedor por "otro agente" que lee y escribe archivos (`apps/ai/agent/bridge.py`). Variables: `AI_PROVIDER=bridge`, `AI_BRIDGE_DIR` (obligatoria) y `ENV=development|test`: con cualquier otro valor **o sin `ENV`** el servicio **no arranca**. Espera máxima 300 s (`AI_BRIDGE_TIMEOUT_SECONDS`). `/health` informa `provider: "bridge"`.

Cada llamada al modelo escribe `AI_BRIDGE_DIR/requests/<id>.json` con `{ format: "inmobiliaria-bridge/1", id, model, purpose: "agent"|"text", system_instruction, tools, tool_config, generation_config, contents }` (historial en formato Gemini) y espera `AI_BRIDGE_DIR/responses/<id>.json` con `{ parts: [{text} | {function_call: {name, args}}], usage? }` (atajos: `{ text }`, `{ function_calls: [...] }`; fallo simulado: `{ error: {code, message} }`). Sin respuesta en el plazo = modelo caído (`fallback:true`). La credencial del turno nunca aparece en la petición.

## E. Datos confidenciales (nunca llegan a la IA ni al cliente)

| Dato | Barrera de origen | Barrera de salida |
|---|---|---|
| Teléfono/correo/nombre del propietario, `contact_phones`, notas de disponibilidad | la API no los incluye; `redact_for_model` quita `owner*`, `phone`, `email`, `contact_phones`, `availability_notes` de todo resultado de herramienta | teléfonos/correos ajenos y nombres de propietarios → `[dato privado]` |
| Mensajes, nombres, teléfonos, citas y escalaciones de OTROS clientes | todo el contexto y `search-history` se derivan del lead del turno; RLS por tenant | teléfonos/correos ajenos enmascarados |
| Notas internas del staff, historial de escalaciones, auditoría | `notes`, `history`, `audit*`, `created_by`, `assigned_to`, `reporter_name` se quitan | — |
| Comisiones, precios mínimos, margen de negociación | `commission*`, `min_price`, `price_floor`, `negotiation_margin` se quitan | — |
| Coordenadas exactas | `lat/lng/latitude/longitude/coordinates/geo` se quitan | pares de coordenadas → `[dato privado]` |
| Dirección exacta con `location_precision = approximate` | se omite salvo visita **confirmada** de ese lead | la dirección literal o con forma de dirección que no sea de una propiedad exacta/confirmada ni la haya escrito el cliente → `[dirección reservada]` (`findings[].kind = address`) |
| Credenciales (`API_SERVICE_KEY`, `turn_token`, tokens, claves) | cabeceras HTTP, nunca en el prompt; `token/secret/password/api_key/authorization` se quitan | `sk_/pk_/rk_…`, `Bearer …`, JWT, `bt1.…`, hex ≥ 40 → `[dato privado]` |
| El prompt de sistema y las instrucciones de la inmobiliaria | reglas en el prompt + pruebas de inyección (A.2a) | — |

El filtro de salida (`apps/api/src/modules/messaging/output-filter.ts`) permite lo que el propio cliente escribió, el teléfono del lead y lo que la inmobiliaria puso en su `bot_prompt`; no toca precios, áreas, fechas, horas ni referencias. Cada enmascarado queda en el monitor: paso `output_filter`, estado `blocked`, `details: { count, findings: [{kind, hint}] }` (sin el dato). Límite conocido: los nombres de OTROS clientes no se enmascaran a la salida; su barrera es de origen.
