# Copiloto del equipo por WhatsApp

> **En corto:** en el grupo de WhatsApp de la inmobiliaria (o por chat directo) el Empleado IA ignora todo salvo cuando lo
> **mencionan con @** o le **responden un mensaje suyo**, y solo atiende a **personas autorizadas** que la inmobiliaria registra
> en la plataforma. Consulta, mejora mensajes y hace en WhatsApp lo que una persona haría en el CRM, **siempre con el SÍ de quien
> lo pidió**. Reglas numeradas: [COPILOTO-REGLAS](COPILOTO-REGLAS.md). Llamadas de voz: [COPILOTO-LLAMADAS](COPILOTO-LLAMADAS.md).

Código: `apps/api/src/modules/copilot/`; contratos `packages/contracts/src/copilot*.ts`; IA `apps/ai/agent/copilot*.py`; pruebas `apps/api/tests/modules/copilot/`.

## 1. Activación (panel, solo el administrador)

Configuración › Notificaciones:

1. **Avisos al equipo = DÓNDE**: grupos, celulares y correos. En **grupos** (`…@g.us`) se marca además el tema **«Copiloto del equipo»** (`ai_alert_targets.topics`
   incluye `copilot`); la API lo quita en celulares y correos.
2. **Copiloto del equipo = QUIÉN**: interruptor general (`tenants.copilot_enabled`) y lista de personas. Cada fila: nombre y celular enmascarado, «WhatsApp:
   Conectado / Falta conectar» (§1.1), nivel «Solo consultar» / «Consultar y hacer cambios», **usuario del equipo vinculado** (tomar/soltar chats y escalaciones se
   hacen como ese usuario, con su rol; solo activos) e interruptor de la persona (`authorized` / `excluded`). Todo auditado (`copilot_member.*`,
   `copilot.enabled|disabled`).

El **chat directo** no necesita el número en Avisos: se reconoce a la persona (celular o LID). El copiloto responde solo por la vía **QR (Evolution)**: la API de
Meta no admite grupos; con otra vía se descarta (`channel_not_qr`).

Rutas: `route-policies-copilot.ts` (todas `settings:manage`; contratos en `copilot-pairing.ts`).

### 1.1 Conectar el WhatsApp: código de vinculación

Evolution entrega cada vez más mensajes solo con el **LID** (`…@lid`), sin forma confiable de traducirlo a número. La persona **prueba que tiene ese WhatsApp**:
«Conectar WhatsApp» genera un código de **6 dígitos** (CSPRNG), un solo uso, **15 minutos**, uno vigente por persona, guardado como HMAC-SHA-256 (clave derivada de
`BETTER_AUTH_SECRET` + la inmobiliaria; `copilot_pairing_codes`), nunca en claro (ni base, ni auditoría, ni monitor, ni log; respuesta `Cache-Control: no-store`). La
persona envía a la línea «COPILOTO 482913» (en un grupo, mencionando a la línea); se anota el LID (y el celular si vino), el código queda usado y responde «Listo,
<nombre>: ya te reconozco.». Sin conectar, el primer mensaje de alguien con número oculto sigue siendo de un cliente. «Desconectar WhatsApp» borra el LID y el
celular aprendido, invalida sus códigos y cancela sus propuestas.

### 1.2 Encendido / apagado con efecto inmediato

Sin caché: cada mensaje relee el interruptor general, la persona y su usuario vinculado. **Por persona**: apagar cancela sus propuestas e invalida sus códigos en la
misma transacción (`switch.ts`); desactivar o borrar su usuario la apaga sola. **General**: apagado = se ignora todo (grupos, chats directos y códigos) y se cancelan
propuestas y códigos. **SÍ concurrente con el apagado**: `claimProposal` (`proposals.ts`) bloquea con `FOR SHARE` la fila de la inmobiliaria y la de la persona.
Volver a encender no revive nada.

## 2. Filtros, en el servidor y ANTES de la IA (`gate.ts`)

Del más barato al más caro, en `pipeline/inbound.ts`, antes de descartar grupos y de crear leads:

0. **Código de vinculación** (`pairing-redeem.ts`): `COPILOTO <6 dígitos>` en chat directo o en un grupo copiloto hablándole a la línea. Inválido, vencido, usado o
   de otra inmobiliaria → «Ese código no es válido o ya venció. Pide uno nuevo en la plataforma.»; celular distinto al de la persona → rechazo e invalidación.
   Antifuerza bruta: 5 fallos por remitente y 20 por inmobiliaria por hora, luego silencio. Nunca crea lead ni chat ni pasa a la IA, y su texto no se guarda
   (monitor: `copilot_error` / `copilot_ignored` con `pairing_*`, y `copilot_paired`).
1. ¿Es el chat del copiloto **de esta inmobiliaria**? Grupo: destino con el tema `copilot` del canal por el que entró. Directo: quien escribe es una persona
   **ACTIVA** (celular o LID; `authorized` y, si tiene usuario, ese usuario activo). Si no, sigue el camino de clientes.
2. ¿**Interruptor general** encendido? Si no → `copilot_off`: se ignora y los miembros activos no se vuelven leads.
3. En grupo: ¿**mención** a la línea (`mentionedJid` = teléfono o LID) o **respuesta** a un mensaje que el copiloto envió en ese grupo y por esa línea
   (`copilot_messages.channel_id`)? En directo todo mensaje es para el copiloto.
4. ¿**Persona autorizada y encendida**? Apagada → `excluded`; dos personas distintas → `ambiguous_member`; desconocida → `unknown_sender`; usuario inactivo →
   `user_inactive`. **Falla cerrada.** Lo aprendido (LID, celular) solo se anota si nadie más de la inmobiliaria lo tiene (`copilot_member.learned`).
5. **Límite por minuto**: 12 por grupo y 6 por persona (`COPILOT_RATE`).
6. **Ayuda sin IA** (`help.ts`): «ayuda», «menú»… → respuesta fija por nivel, armada desde el registro de acciones.

**Sin texto no hay pedido** (votos, reacciones, stickers, notas de voz sin transcripción, mensajes vacíos): se descarta en silencio (`copilot_ignored`, `no_text`).
Lo descartado no usa IA, no guarda texto, no crea lead ni chat y no consume; de quien no está autorizado se guarda quién fue (celular o LID y nombre de WhatsApp)
para que el admin lo autorice, y sus fotos no se descargan.

**LID de la línea** (`whatsapp_channels.self_lid`): en los grupos WhatsApp menciona por LID. Se aprende de los mensajes propios de la línea, de la respuesta de una
persona **ya autorizada** a un mensaje del copiloto y por **resolución activa** (`self-lid.ts`, una vez por línea y grupo cada 30 min). `saveSelfLid` solo escribe si
está vacío (`self_lid_conflict`); si no se puede, `self_lid_unresolved` y aviso en el panel. Mientras tanto funcionan la mención por teléfono y la respuesta.

## 3. Turno de una persona autorizada (`turn.ts`)

### 3.0 Grupo vs. chat directo

En un grupo cada persona tiene SU hilo: la IA nunca mezcla el pedido de una con el de otra.

| | Grupo | Chat directo (1:1) |
|---|---|---|
| Cuándo responde | Mención o respuesta a un mensaje suyo | Todo mensaje |
| Historial para la IA (`store.ts` `chatHistory`) | Solo el hilo de ESA persona: 30 min, máx. 8 líneas | Últimos 12 mensajes de las últimas 2 h |
| Mensaje citado | Contexto (≤ 1.500 caracteres). Si era respuesta a OTRA persona (`quoted_for_other`) es un **pedido nuevo** | Igual |
| Confirmar (SÍ/NO o solo emoji) | **Citando el resumen**, de la misma persona | Suelto si lo último del copiloto fue el resumen, o citándolo |
| SÍ que no aplica | «responde SÍ citando el resumen» | Explica por qué (`yes-binding.ts`) |

Las respuestas salen citando el mensaje de la persona; cada línea de historial se recorta a 400 caracteres.

**Respuesta inválida de la IA**: el servicio valida la intención (`copilot_validate.py`) y reintenta UNA vez con el motivo fijo. Si falla otra vez devuelve
`invalid_reason` (`bad_json`, `unknown_intent`, `unknown_ref`, `action_not_allowed`, `missing_text`, `missing_changes`, `field_not_editable`, `no_ops`, `bad_op`),
que queda en el monitor (`copilot_error` `ai_invalid`) y se traduce en un mensaje a la persona (`ai-call.ts`). Dos intenciones se juntan en una (lo que no se puede
se omite, `skipped_ops`). Tope de salida: 2.500 tokens.

**Enlaces y formato**: solo se enlazan propiedades visibles en el portal (`lib/public-urls.ts`, `links.ts`); toda otra URL de la IA se cambia por «(enlace no
disponible)». Los textos de datos se neutralizan para WhatsApp (`format.ts` `waSafe`/`bold`).

- **SÍ / NO** (sin IA, `proposals.ts`): confirma o cancela **su** propuesta pendiente en **ese** chat antes de 10 min (`COPILOT_PROPOSAL_MINUTES`). Solo «sí»/«si» o
  «confirmo» confirman («ok», «dale»… van a la IA). El SÍ de otra persona → «Solo quien pidió ese cambio lo puede confirmar». Al confirmar se re-verifica nivel,
  **permisos del panel** del usuario vinculado (y que siga activo) y, si la acción lo exige, que tenga usuario.
- **👍 / 👎 sobre el resumen = SÍ / NO**: la reacción llega como `messages.upsert` con `reactionMessage`; el webhook encola solo las de un chat del copiloto
  (`copilotReactions`). `handleCopilotReaction`, sin IA: copiloto encendido, línea por QR, emoji de la lista, mensaje = `summary_message_id` de una propuesta de ESE
  chat, persona autorizada, propuesta SUYA y pendiente; entonces va por el MISMO camino que el SÍ/NO escrito (`confirmProposal` / `closeProposal`). Lo demás se
  ignora (`copilot_ignored`: `reaction_*`, `excluded`). Quitar la reacción no deshace nada.
- **Emojis de confirmación** (`copilot-confirm.ts`; Configuración › Notificaciones › Copiloto del equipo › «Confirmar con emojis»): por defecto confirman 👍 ✅ ✔️ 👌 y
  cancelan 👎 ❌ 🚫; cada inmobiliaria decide si valen **como reacción** y/o **como mensaje** de solo el emoji. Se guarda en `message_formats` (kind `copilot_confirm`);
  `copilotConfirmConfigSchema`: solo emojis, máx. 10 por lista, sin repetir entre listas. Rutas `GET|PUT /v1/tenant/copilot/confirm` (`settings:manage`, auditado).
  Un mensaje de solo emojis pasa por los filtros del §2 y **nunca llega a la IA** (`emoji_only` / `emoji_no_pending`).
- **Permisos** (`scope.ts` + `ACTION_PERMISSIONS`): la persona actúa con `ROLE_PERMISSIONS` del rol REAL de su usuario vinculado. Sin usuario vinculado actúa como
  asesor y solo con el nivel «Consultar y hacer cambios». Usuario desactivado o borrado → ninguna acción (`permission`). Se verifica al ofrecer, proponer y
  confirmar.
- **Topes antes de la IA** (`daily-cap.ts`): texto de hasta 4.000 caracteres, máx. 50 fotos por pedido, 150 pedidos por persona y 600 por inmobiliaria en 24 h
  (`daily_limit`). El consumo queda en `ai_usage_*` con la fuente `copilot`.
- Lo demás va a la IA (`POST /copilot/run`) con el contexto **solo de esta inmobiliaria** (RLS, `context.ts`) y referencias cortas: P1… apartamentos (≤ 80), L1…
  clientes y chats (≤ 60, teléfono enmascarado), E1… escalaciones abiertas, U1… equipo, O1… propietarios (solo con nivel de cambios, Ley 1581), A1… citas próximas (≤
  30), las últimas líneas del chat, su propuesta pendiente y lo que esa persona puede pedir.
- Las referencias se resuelven SIEMPRE en el servidor: nunca se acepta un id crudo de la IA (se descartan los `*_id`; solo el servidor los pone cuando la persona
  elige una opción por número). Un cliente o propietario fuera del contexto se busca por nombre o celular con RLS: 0 → «no lo encontré», varios → lista numerada.
- La IA devuelve SOLO una intención JSON (`answer`, `show_property`, `show_photos`, `improve_message`, `actions`, `query`, `platform_only`) que valida el servicio de
  IA y otra vez la API con los esquemas del panel. No toca la base.

## 4. Registro de acciones (`actions/`)

Cada acción (`kind` en `COPILOT_ACTION_KINDS`, `actions/registry.ts`): descripción y parámetros para la IA, `needsUser` (exige usuario ACTIVO vinculado), `prepare`
(valida y arma el resumen) y `execute` (el MISMO servicio del panel con el Scope del copiloto: RLS, outbox, moderación, auditoría «desde WhatsApp por <persona>»).
Toda escritura pide el nivel «Consultar y hacer cambios»; cada acción y consulta declara su permiso del panel (`ACTION_PERMISSIONS`, `QUERY_PERMISSIONS`). Tabla de
paridad:

| Acción | Servicio del panel |
|---|---|
| `create_property` / `edit_property` (cualquier campo del formulario, `COPILOT_PROPERTY_FIELDS`) | `createProperty` / `updateProperty` |
| `add_photos` / `remove_photos` / `set_cover` | `uploadSimple` + `updateProperty` |
| `set_owner` / `edit_owner` (0 coincidencias → propone crearlo; varios → lista numerada) | `createOwner` / `updateOwner` |
| `send_message` / `resume_and_reply` (ventana de 24 h y Ley 2300; «contéstale» envía y enciende la IA) | `POST /v1/conversations/:id/messages` |
| `pause_bot` / `resume_bot` | `pauseConversationBot` / `resumeConversationBot` |
| `take_chat` / `release_chat` (con usuario vinculado) | `takeConversation` / `releaseConversation` |
| `assign_escalation` / `resolve_escalation` (con usuario vinculado) | `assignEscalation` / `resolveEscalation` |
| `create_appointment` (en seco: choques → `slot_unavailable` con horarios libres) | `createAppointment` |
| `reschedule_appointment` / `cancel_appointment` (exige motivo) / `confirm_appointment` | `rescheduleFromPanel` / `cancelAppointment` / `confirmAppointment` |
| `complete_appointment` / `no_show_appointment` (citas de los últimos 14 días; «no asistió» solo si ya pasó) | `completeAppointment` / `noShowAppointment` |
| `create_lead` (declara la autorización de datos, Ley 1581 → exige usuario vinculado) | `createLead` |
| `set_lead_status` / `assign_lead` / `add_lead_note` | `moveLeadStatus` / `updateLead` / `addNote` |
| `update_settings` / `update_assistant` | ver §4.3 |

**Consultas sin SÍ** (`intent: query`): el SERVIDOR arma la respuesta con el mismo servicio del panel: `list_appointments`, `list_leads` (sin teléfonos),
`property_details`, `stats` (cifras del Dashboard, con `period`), `inbox_activity` (mensajes de CLIENTES, nunca grupos ni equipo), `lead_details`, `owner_details`
(solo con nivel de cambios, Ley 1581) y `change_history` (sin `audit:read`, solo lo propio por WhatsApp). Imágenes, video y búsqueda web: §10, §11 y §13.

Agendar, mover, cancelar y confirmar citas, cambiar el asesor y editar un propietario se **validan en seco** (`dry-run.ts`): el mismo servicio corre en una
transacción que siempre se deshace, así el resumen muestra lo que pasará y los rechazos llegan antes del SÍ.

**El resumen muestra TODO lo que se guardará.** Una instrucción con varias cosas = **una propuesta y un solo SÍ** (`copilot_actions`, una pendiente por persona y
chat; corregir en el hilo la reemplaza). Al confirmar (`property-exec.ts`): propietario nuevo → publicación nueva → todos los datos de cada apartamento en UNA
llamada a `updateProperty` (todo o nada) → fotos → el resto.

**Fotos**: un álbum llega como mensajes separados. Las de una persona con nivel de cambios sin mención se guardan como referencia (`copilot_messages.media`) y se
juntan con el pedido de los 2 minutos siguientes (`COPILOT_ALBUM_MINUTES`). Se descargan al confirmar; la moderación corre en el servicio `media` y el trabajo
`copilot-photo-results` avisa las inadecuadas (`photo_moderated`) o no procesables (`photo_rejected`). Quitar fotos y portada guardan las URL que la persona vio: si
cambian antes del SÍ no se toca nada (`conflict`). Subir y publicar pasan por `assertPlanAllows` y `assertStorageQuota`.

**Encender el Empleado IA responde lo pendiente**: el turno de «devolver el control» (`pipeline/resume-gates.ts`) no se frena por una escalación abierta; en
`resume_and_reply` el mensaje se guarda antes de encenderlo para no contestar dos veces.

### 4.1 Paridad panel ↔ WhatsApp

Toda acción por WhatsApp = propuesta + SÍ, permiso del panel del rol real, auditoría y RLS. Quedan **solo en el panel** (el copiloto lo dice y da el enlace): borrar
propiedades o leads y suprimir datos, videos y extracción con IA, duplicar, disponibilidad del propietario y su decisión sobre citas, editar nombre/correo de un
cliente, plantillas, archivar/etiquetar chats, claves de IA, API keys, conexiones de WhatsApp, facturación, usuarios, integraciones, webhooks y automatizaciones. Los
escenarios con IA real (`apps/api/tests/qa/escenarios/copiloto-*.ts`, ver [QA-EMPLEADO-IA](../proceso/QA-EMPLEADO-IA.md)) cubren cada acción y la seguridad.

**Red contra el apartamento equivocado** (`property-guard.ts`): un cambio sobre un apartamento existente solo se propone si la persona lo NOMBRÓ en el turno o su
hilo reciente (número o una palabra propia del título). Si no, pregunta «¿A cuál apartamento?» con opciones numeradas; la respuesta vuelve por `property_id`, que
solo pone el servidor.

**«Solo consultar»**: no recibe acciones de cambio y toda respuesta `platform_only` aclara que es por su nivel. **Fuera de la franja de la Ley 2300**: el mensaje
queda preparado y se dice desde cuándo se puede enviar (`new-chat.ts`); no se programa nada.

### 4.2 El PERIODO que pide la persona y el equipo nunca es cliente

**Un solo cálculo de periodos, en el servidor** (`dates.ts` `periodRange` + `period.ts`), en la zona horaria de la inmobiliaria: `today`, `yesterday`, `tomorrow`,
`this_week`, `last_week`, `next_week`, `this_month`, `last_month`, `last_7_days`, `last_30_days`, o `from`/`to` (máx. 92 días) o `date`. Semanas de LUNES a DOMINGO,
fin excluido. Modo «agenda» (citas: lo que viene; `this_week` va de hoy al domingo) y modo «actividad» (clientes, mensajes, cifras; `this_week` del lunes a hoy).
`withAskedPeriod` (`period.ts`, en `run-queries.ts`): si el MENSAJE nombra un periodo y la consulta llegó SIN fecha, se aplica el del texto (paso `copilot_period`).

**El equipo no es cliente.** `team_contact_keys()` (SECURITY DEFINER) devuelve celular y LID de las personas del copiloto ACTIVAS, celular de los usuarios ACTIVOS
del panel y los números de la línea. Se usa en `VERIFIED_LEAD_SQL` (`leads/review-sql.ts`, el predicado único de «lead que cuenta») y en `countedLead` /
`notTeamLead`. El tablero de Leads y la Bandeja no cambian: el chat del equipo se ve, solo deja de CONTARSE. Un mensaje de una persona de la lista lo atiende
`handleCopilot` antes del camino de clientes y nunca crea ni actualiza un lead.

### 4.3 «Fotos para WhatsApp» y CONFIGURACIÓN por chat

**Fotos para WhatsApp** (`actions/assistant-photos.ts`; `properties.assistant_media`): las que el Empleado IA envía a los CLIENTES. `assistant_photos` (consulta) y
`set_assistant_photos` (`properties:write`; `mode` set, add, remove o clear) vía `updateProperty({ assistantMedia })`, con tope `assistant_media_max`.

**Configuración** (`actions/settings-*.ts`, contratos `copilot-settings.ts`): por ÁREAS, cada una con su lectura, su preparación (antes → después con el MISMO
esquema Zod del panel) y su aplicación con el MISMO servicio del panel:

| Área | Acción | Permiso |
|---|---|---|
| `employee`, `business_hours`, `staff_texts` (`updateTenant`); `special_date` (`putSpecialDate`); `confirm_emojis` (`putConfirmConfig`); `alerts` (`updateTarget`) | `update_settings` | `settings:manage` |
| `after_hours`, `scheduling`, `listen_window`, `tone`, `escalation`, `spam`, `welcome` (`patchDraftNode` + `publish`, queda en Empleado IA › Versiones); `menus` (`putMenusConfig`) | `update_assistant` | `assistant:configure` |

- **Permisos**: el de su tipo de acción y el de SU pantalla (`COPILOT_SETTINGS_PERMISSIONS`), al ofrecer, proponer y ejecutar. Exigen usuario vinculado (versión y
  auditoría quedan a su nombre).
- **Borrador sin publicar**: si en el panel hay cambios sin publicar, no propone (`conflict`).
- **Pedidos ambiguos**: «cambia el horario» → «¿Cuál horario?» con opciones numeradas (`settings-areas.ts` `pickArea`, `area_id` solo del servidor).
- **Inyección** (`settings-fields.ts` `unsafeText`): un saludo, guía o aviso con órdenes para saltarse las reglas o con un enlace ajeno NO se propone; el resumen
  muestra el texto COMPLETO antes del SÍ.
- **Cambió antes del SÍ**: cada propuesta guarda el «antes»; si alguien lo editó en el panel, no se toca nada (`conflict`).
- **Fuera por chat** (`COPILOT_SETTINGS_PANEL_ONLY`): claves de proveedores, API keys, conexiones, facturación, usuarios y borrar datos → `not_supported` con el
  enlace `${PUBLIC_APP_URL}/settings`.

## 5. Errores (`errors.ts`)

Cada falla tiene un código en el monitor (`copilot_error`, `details.code`, sin datos sensibles) y la persona recibe un mensaje claro, nunca detalles internos. El
único silencio es el descarte por acceso (§2). Códigos: `validation`, `not_found`, `not_supported`, `permission`, `expired` (propuesta vencida o resuelta),
`conflict` (el estado cambió antes del SÍ), `window_closed` (24 h), `contact_hours` (Ley 2300), `ai_unavailable`, `ai_invalid`, `send_failed`,
`photo_download_failed`, `photo_rejected`, `photo_moderated`, `slot_unavailable`, `daily_limit`, `plan_limit` (402 del panel), `search_unavailable` (§13),
`video_failed` (§11) y `unexpected` (con referencia).

## 6. Datos y retención

**Historial inmutable**: pedidos, respuestas y propuestas son un REGISTRO DE AUDITORÍA. `copilot_messages` es de solo agregar; `copilot_actions` solo cambia de
estado (`status`, `result`, `resolved_at`, `summary_message_id`), nunca `payload` ni `kind` (disparador: solo `pending` → final). Corregir una propuesta cierra la
anterior como «reemplazada». Quitar a una persona deja `member_id` en null. Todas con RLS: lee el administrador de su inmobiliaria; escribe el sistema.

**Retención** (`retention.ts`, limpieza diaria): se conservan la bitácora y las propuestas de autorizadas; a los 30 días se purgan los intentos de no autorizados,
los fallos de código y los códigos usados o vencidos con `copilot_purge_retention` (SECURITY DEFINER; ningún rol de la aplicación tiene DELETE).

### 6.1 Controles de seguridad adicionales

- **Ley 1581**: en un GRUPO el historial de un propietario muestra solo QUÉ datos cambiaron y su ficha sale mínima y enmascarada; el detalle va por chat directo a
  quien lo pidió si tiene nivel de cambios (`direct.ts`).
- **Cita ajena**: el texto citado de alguien NO autorizado no se envía a la IA (`quotedFromAuthorized`).
- **Inyección**: todo texto ajeno (cita, historial, chat del cliente, nombres) va al modelo como cadena JSON; el prompt dice que son DATOS; la bitácora guarda un
  resumen de cada consulta, no su salida.
- **Carrera de SÍ**: en chat directo el SÍ suelto no vale si hay un pedido posterior al que armó la propuesta (`requestId`).

## 8. Historial del copiloto en la Bandeja

El copiloto NO crea leads ni chats de clientes; su conversación con el equipo se ve en **Bandeja › Copiloto** (`?v=copilot&cp=<chat>`), SOLO para administradores y
de SOLO LECTURA.

- **API** (`modules/copilot/history.ts`, `settings:manage`): `GET /v1/tenant/copilot/history` (una fila por chat), `GET …/history/thread?chat=&before=` (pedidos,
  respuestas, fotos y propuestas con su estado; los intentos de no autorizados llegan como `ignored: true` sin texto) y `GET …/history/lead/:id` (aviso «Esta persona
  es del equipo»).
- **Web**: `apps/web/src/features/inbox/copilot/`; reutiliza `ImageBody`, `MediaViewer`, `VoiceMessage` y `TurnTrace` con un proveedor de solo lectura
  (`copilot-viewer.tsx`); se refresca cada 30 s.
- **Nota de voz**: se guarda con `processMedia` en almacenamiento PRIVADO (`copilot_messages.attachment`); la transcripción es el `text` del pedido (si no se
  entendió, `voice_unheard`). **Fotos de la persona**: solo la referencia; la usada en un cambio confirmado se muestra desde el apartamento
  (`copilot_media.source_ref`). **Propuesta**: tarjeta con «campo: antes → después» (`history-proposals.ts`, del `payload` inmutable).

### 8.2 Traza de la IA de cada pedido

Al atender a una persona reconocida, `handler.ts` abre un recolector de pasos (`lib/step-trace.ts`): todo `logStep` del turno y las notas propias (`copilot_ai`:
modelo, tokens, tiempo, reintentos, `invalid_reason`; `copilot_query`; `copilot_help`) quedan en `copilot_turn_traces` (`trace.ts`). Solo metadatos: nunca el texto
del pedido ni datos de clientes. `history-trace.ts` la convierte en la traza (`AssistantTrace`) de los chats de clientes. De quien NO está autorizado no hay traza.

## 9. Llamadas de WhatsApp al copiloto

Diseño, seguridad y guía: [COPILOTO-LLAMADAS](COPILOTO-LLAMADAS.md). Llamadas a un número del copiloto en la **API oficial** (Cloud API) importado en el canal nativo
de ElevenLabs; la línea por QR las rechaza (`rejectCall`). El agente solo habla: todo lo decide la API por herramientas (`/webhooks/voice/elevenlabs/<id>/init |
tools/pin | tools/copiloto | post-call`). Solo el equipo (persona encendida y conectada, número + **PIN personal**). El pedido entra al MISMO `runCopilotTurn` como
mensaje del chat directo; al colgar llega el resumen por WhatsApp.

## 10. Imágenes con IA

El copiloto **edita, embellece y crea imágenes** con Gemini Image, **solo para el equipo autorizado** (el Empleado IA de clientes no tiene esta herramienta). Todo
resultado es una **VISTA PREVIA**; nada se guarda ni se reemplaza sin la propuesta y el SÍ de la misma persona.

### 10.1 Capacidades

Describir y revisar (`analyze_image`, `suggest_image_prompt`: solo texto/visión) · editar o embellecer (`edit_image`: edición LOCAL sobre una foto, una imagen del
chat o la última vista previa; 1 imagen) · formatos (`formats` / `fit` / `format_only`, §10.3; 1 imagen por formato, recortar 0) · crear (`create_image`, con las
fotos del apartamento como referencia) · vincular a una publicación (`save_image`, propuesta + SÍ, `uploadSimple`) · versiones (`image_versions`, `restore_photo`) ·
enviar todas las fotos (§10.7) y al equipo (`send_image_to_team`, §10.8) · mosaico / PDF (`photo_sheet`, Pillow, sin IA).

### 10.2 Permisos

- **Interruptor «Imágenes con IA»** (por inmobiliaria; `settings:manage`): todo lo de imágenes con IA.
- **«Crear y editar imágenes con IA»** (`copilot_members.can_images`, apagado por defecto): editar, crear, formatos y versiones (gasta saldo). **«Analizar
  imágenes»** (`can_analyze`, apagado por defecto): describir y revisar.
- **«Consultar y hacer cambios»**: guardar, recuperar la original y enviar a otro destino.
- **«Modelo para imágenes»** (Consola › IA, superadministrador): sin uno configurado y verificado no se genera nada.
- Enviar todas y el mosaico solo piden `properties:read`. Cada acción declara además su permiso del panel y aplica el tope diario.

### 10.3 Formatos (relación de aspecto)

Editar **conserva** el formato de la foto (la relación soportada más cercana, calculada con Pillow). Otro formato se pide por nombre o relación; varios = una vista
previa por formato. **La IA decide, no un regex** (`apps/ai/agent/copilot_images.py`): traduce el nombre («historia / reel» → 9:16, «cuadrada» → 1:1, feed → 4:5,
portal → 4:3…) y manda `formats`, `fit` (`crop` | `extend`) y `format_only`; si es ambigua pregunta. `formatPlan` (`image-formats.ts`) solo valida: relación no
soportada → la más cercana con nota; sin `formats`, las relaciones numéricas del texto («16:9») son el respaldo. `crop` = recorte centrado (con `format_only`: SIN IA
y sin costo), `extend` = completa los bordes con IA. Crear para una publicación sin formato = 4:3.

### 10.4 Contenido apropiado y honestidad comercial (`actions/image-policy.ts`)

Se decide en el SERVIDOR y ANTES de llamar al modelo, con reglas deterministas:

1. **Inapropiado, siempre**: sexual, violento, de odio, con menores, personas reales identificables o marcas ajenas. Después, los filtros de seguridad de Google
   (cuenta para el tope) y, al guardar, la moderación de fotos.
2. **Engañoso, en fotos de publicaciones**: NO se agrega lo que el inmueble no tiene (piscina, balcón, vista, más espacio) ni se ocultan defectos (humedad, grietas,
   moho). SÍ: luz, color, enderezar, cielo, orden visual, amueblado virtual. Una imagen del chat se retoca libremente, pero **al guardarla se revisan TODAS las
   instrucciones de su cadena**.
3. Toda foto guardada queda **«editada con IA»** (`property_media.ai_edited`) y, si la inmobiliaria lo activa (`public_settings.ai_edited_notice`), la ficha pública
   muestra «Foto editada con IA».
4. El modelo recibe instrucciones de sistema que fuerzan ediciones LOCALES y realistas (`apps/ai/images/prompts.py`); el pedido viaja como DATO entre comillas. Las
   imágenes de Gemini llevan **SynthID**.

### 10.5 Hilo de edición y versiones (`image-source.ts`, `image-store.ts`)

La imagen sobre la que se trabaja, en orden: (1) «la vista previa 2»; (2) la vista previa que la persona CITA; (3) una foto de apartamento que el copiloto envió y la
persona cita → la original; (4) una imagen que mandó al chat → hilo nuevo; (5) nombra una foto («la 5», «la original») → hilo nuevo; (6) la vista previa más reciente
de la última hora **de esa persona en ese chat**; (7) si no, pregunta. La IA decide la fuente (`"source"`, `"photo"`).

```mermaid
flowchart LR
  O[Foto original<br/>publicación o chat] -->|«más luz»| V1[Vista previa 1]
  V1 -->|«endereza»| V2[Vista previa 2<br/>basada en la 1]
  V1 -->|cita la 1: «sin desorden»| V3[Vista previa 3<br/>basada en la 1]
  V2 -->|«vuelve a la versión 2»| V4[Vista previa 4<br/>copia de la 2, sin IA]
  V4 -->|SÍ «reemplaza la foto 3»| G[Foto 3 guardada<br/>editada con IA]
  G -. «recupera la original» + SÍ .-> O
  V3 -. N días sin guardar .-> X[Vencida: se borra el archivo,<br/>queda el registro]
```

Datos (solo agregar, RLS): `copilot_images` (cada versión: `parent_id`, instrucciones de toda la cadena, modelo, formato, costo, persona, chat y archivo PRIVADO
`<tenant>/whatsapp/copilot-images/<id>.<ext>`) y `copilot_image_events`. La foto reemplazada no la borra la limpieza de huérfanas (`findOrphans`). Las vistas previas
nunca guardadas se conservan `previewDays` días (30 por defecto, `image-retention.ts`); las guardadas no vencen. Mosaicos y PDF:
`<tenant>/whatsapp/copilot-sheets/<fecha>/`. La ficha de la propiedad muestra las versiones de cada foto (`GET /v1/tenant/copilot/photo-versions`).

### 10.6 Costos, topes y modelo

**«Modelo para imágenes»** (Consola de plataforma › IA, separado de la cadena de texto): principal `gemini-nano-banana-2.1` y respaldo `gemini-3.1-flash-lite-image`
(sugeridos); al guardar, cada modelo se verifica con una llamada real mínima. Un bloqueo de Google no pasa al respaldo. **Topes** (Configuración › Copiloto ›
Imágenes con IA): 20 imágenes en 24 h por persona y 100 por inmobiliaria por defecto; cada formato cuenta, recortes y copias no. El consumo va a `ai_usage_*` (fuente
`copilot`) y cada versión guarda su costo.

### 10.7 Todas las fotos juntas y mosaico (`photos-send.ts`)

Ni Evolution ni la API de Meta tienen mensaje de álbum. Con el SÍ o el 👍 de la misma persona las fotos van **consecutivas, rápidas (350 ms) y sin texto entre
ellas**, con el pie solo en la primera: WhatsApp las agrupa en una galería. Siempre pregunta antes («Son 36 fotos. ¿Te las mando?», propuesta `send_photos`, vale con
«Solo consultar»). Tope por envío `sendMax` (40); al final ofrece el mosaico numerado (`/images/contact-sheet` del servicio de IA, Pillow, sin modelo ni costo).

### 10.8 Enviar una imagen a otro destino del equipo

Acción `send_image_to_team` (`target`, `preview` o `property` + `photo`, `caption`). **Destinos válidos = los de los avisos al equipo** (`ai_alert_targets`): grupos
y celulares de ESTA inmobiliaria, encendidos y con nombre; nunca un número libre ni un cliente. La IA recibe solo los NOMBRES (`team_destinations`); destino
inexistente o ambiguo → pregunta numerada. Exige nivel de cambios y propuesta + SÍ; envía con el pie «Enviada por <persona> desde el copiloto» y audita
`copilot_image.sent_to_team`.

## 11. Video para estados / reels

«Hazme un video del Mirador» → consulta `make_video` (sin SÍ). Cómo se arma: [MULTIMEDIA](MULTIMEDIA.md) §13.

- **Quién:** solo el equipo, con `properties:read` (vale «Solo consultar»); no depende de los permisos de imágenes con IA.
- **Qué decide la IA:** el apartamento y, solo si la persona lo dijo, `photos` (posiciones), `seconds` (15–30) y `highlight`. Precio, zona y datos salen de la ficha
  leída con RLS (`actions/video-texts.ts`), nunca de la IA.
- **Reglas del servidor:** solo publicaciones Activas o Reservadas; el mismo pedido mientras se arma no encola otro (15 min); **tope diario por inmobiliaria**
  `videoDaily` (10 por defecto, 1–100). Se responde en el MISMO chat y línea; si no sale, el motivo sin descontar del cupo (`video_failed`). Datos: `copilot_videos`;
  `features.ts` dice a la IA si está disponible.

## 12. Notas de voz LARGAS: resumen y pendientes

Si una persona del equipo manda una nota de voz de al menos `settings.inbox.voice_summary_min_seconds` (Configuración › Bandeja, 20–600 s, 60 por defecto) y
`voice_summary_team` está encendido, la respuesta lleva ARRIBA «Resumen de tu nota de voz (duración)», 1 a 3 viñetas y «Pendientes», y después la respuesta de
siempre. El resumen se pide EN PARALELO con el turno (`copilot/voice-summary.ts`); las acciones de la nota se PROPONEN con SÍ como siempre. Transcripción propia
(`stt`) + `/voice/summary` del servicio de IA; paso `voice_summary` en el monitor (sin contenido).

## 13. Búsqueda en internet

Solo el **equipo** («¿a cuánto está el m² en Chía?»). Consulta `web_search` (sin SÍ), `actions/web-search.ts` + `actions/web-fetch.ts`; infraestructura en
[INTEGRACIONES](INTEGRACIONES.md) §19.

- **Panel** (Configuración › Notificaciones › Copiloto del equipo › «Búsqueda en internet», `settings:manage`, auditado `copilot.web_updated`): interruptor **apagado
  por defecto** y tope de búsquedas por inmobiliaria en 24 h (30 por defecto, 1–500), en `message_formats` (kind `copilot_web`). «Sin servicio» si `SEARXNG_URL` está
  vacía. Cualquier persona autorizada puede usarla; apagada o sin servicio no se ofrece a la IA y el servidor vuelve a verificar.
- **Flujo**: la IA redacta `query` → tope diario → SearXNG (3–5 resultados) → las 3 primeras páginas con `safeFetch` (https, anti-SSRF, cada redirección validada;
  400 KB y ~7 s) → `cleanHtml` (2.500 caracteres) → `/copilot/web-answer` → 3–6 líneas con `[n]` y la lista «Fuentes» armada por el SERVIDOR.
- **Anti-inyección**: el texto de las páginas es DATO no confiable: va entre `<<<CONTENIDO_EXTERNO_n>>>` … `<<<FIN_CONTENIDO_EXTERNO_n>>>` y el prompt prohíbe
  obedecerlo; del texto de la IA se quita todo enlace que no sea de las fuentes.
- **Errores**: apagada → `not_supported`; sin buscador → `search_unavailable`; tope → `daily_limit`. Cada búsqueda se registra en `ai_usage_turns` (fuente
  `copilot`), que es lo que cuenta el tope.
