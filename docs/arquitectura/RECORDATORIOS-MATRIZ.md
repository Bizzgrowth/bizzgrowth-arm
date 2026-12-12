# Recordatorios de citas: valores por defecto y matriz de casos

> **En corto:** recordatorios de citas: 1 h antes por defecto, horario legal de contacto y la matriz de casos con su prueba.
> **Diagrama:** [agendamiento con avisos](../diagramas/secuencias.md#d-agendamiento-con-avisos-cliente-equipo-y-propietario)

Complemento de `ASISTENTE-CONFIGURABLE.md` §8, §21 y §24. Al cliente se le notifica **1 hora antes**. Código: `packages/contracts/src/assistant/` (nodo),
`apps/api/src/modules/messaging/appointments/reminder-plan.ts` (cuándo sale, puro),
`apps/api/src/jobs/automations/reminders.ts` + `reminder-client.ts` (el job),
`modules/messaging/contact-hours.ts` (franja), `client-notice.ts` (topes), `appointments/reschedule.ts`.

## 1. Valores por defecto (nodo «Recordatorios y confirmación», editable en `/empleado-ia`)

| Campo | Por defecto | Rango |
|---|---|---|
| `first_reminder` / `first_reminder_hours` | **apagado** / 24 | 4–72 |
| `final_reminder` / `final_reminder_hours` | sí / **1** (con `ask_confirmation`: sí; el SÍ/NO va en el final) | 1–3 |
| `min_gap_hours` (margen del primero) / `final_min_gap_minutes` | 8 / **60** | 1–24 / 15–180 |
| `decline_cancels` | **apagado**: el NO no cancela solo | — |

En el nodo **Agendamiento**, `auto_confirm` («Confirmar automáticamente», apagado; §4). Garantías fijas: nunca a
menos de 30 min de la visita, nunca después de ella, nunca fuera de la franja. El esquema del nodo tiene
`schema_version` 5 (`upgradeV4` en `contracts/migrate.ts` convierte las anteriores al leer); la IA lo acepta
(`ASSISTANT_SCHEMA_VERSION`, también en `apps/ai/app/constants.py`): al actualizar, despliega la API antes que la IA.

## 2. Matriz de casos (cada fila con su prueba)

Pruebas en `apps/api/tests/`: `modules/messaging/appointments/reminder-matrix.test.ts` («unit»),
`jobs/reminder-matrix.int.test.ts` («job»), `modules/appointments/reschedule-confirmation.int.test.ts` («R»)
y `apps/ai/tests/` («pytest»). Hora de Bogotá.

| # | Caso | Qué pasa | Prueba |
|---|---|---|---|
| M1 | Agendar a las 5:00 una visita de las 8:00 | Final a las **7:00** con SÍ/NO, sin adelantarse ni repetirse | unit, job, pytest |
| M2 | Agendar a las 7:30 una visita de las 8:00 | Sin recordatorio (`too_close`); el Empleado IA no promete ninguno | unit, job |
| M3 | Visita de sábado 8:00, domingo, festivo o lunes 7:00 | **No sale** (nota `skipped_hours`): nunca se adelanta a la noche anterior. Sábado 8:30 o 9:00 sale a las 8:00. Para avisar en esos casos se enciende el primero | unit, job |
| M4 | Cita reprogramada (M5: cancelada o no asistió → nada sale) | Reinicia marcas y SÍ/NO; plan desde la hora de reprogramar; sale una vez | unit, job, R4 |
| M6 | El cliente responde NO | Sigue agendada (`declined`); el asesor recibe aviso (`appointment.client_declined`); no salen más; el Empleado IA pregunta si reagendar. Se cancela sola solo con `decline_cancels` | job, unit, pytest |
| M7 | Espera confirmación del PROPIETARIO | No sale en `pending_approval`; si la aprueba a tiempo, sale | job, pytest |
| M8 | Varias visitas del mismo cliente el mismo día | Máx. 2 avisos al cliente en 24 h y 3 por cita; el asesor recibe la nota «no le llegó a …» | job |
| M9, M10 | Zona horaria (`settings.timezone`; festivos solo con `country = CO`) y job atrasado | Sale tarde solo si faltan ≥ 30 min; después nunca; nota «no salió a tiempo» una vez | unit, job |
| M11 | Meta fuera de 24 h | Siempre plantilla; si está rechazada o en revisión, se devuelve el aviso, con nota y aviso al asesor | job |
| M12 | El cliente NO responde al SÍ/NO | Con `unconfirmed_alert` (encendido) y `unconfirmed_alert_minutes` (30), el equipo recibe UN aviso por los destinos del tema «citas». No se cancela | `tests/modules/appointments/` |
| R1 | Reprogramar desde el chat una cita CONFIRMADA | Vuelve a `scheduled`, con nota y aviso al asesor (con `auto_confirm` se re-confirma sola; si la mueve el equipo desde el panel se mantiene) | R1–R3, pytest |
| R4 | Reprogramar el mismo día con poco margen | Plan recalculado; la anticipación mínima de Agendamiento (2 h) impide moverla más cerca. Cancelada = nada sale; pasar el tope = `RESCHEDULE_LIMIT` y escalación | R4–R6 |

## 4. Confirmación de la cita (`auto_confirm`) y tarjeta de la cita

La tarjeta «Recordatorios» de la cita muestra `planned`, `sent`, `off`, `too_close`, `overlap`, `outside_hours`, `missed` o `declined`.


Apagado: la cita del Empleado IA queda `scheduled` hasta que el equipo la confirme (el Empleado IA no dice
«confirmada»). Encendido: si la agenda validó el cupo y el propietario no exige aprobación, nace `confirmed`
(con ubicación aproximada, la dirección exacta se comparte desde ese momento). Con aprobación del propietario:
`pending_approval`.

## 7. Automatizaciones del Empleado IA hacia clientes

Tres envíos que **inicia** el Empleado IA, **apagados por defecto**, en Empleado IA › Automatizaciones
(`automations:manage`), auditados (`automation.<tipo>.sent|skipped` con motivo; también en el monitor) y visibles
en la Bandeja (`messages.details.automation`). Código: `modules/messaging/client-automations/`,
`jobs/automations/{cold-followup,visit-survey,reminder-options}.ts`, IA en `apps/ai/agent/automations.py`
(`/automations/followup`, `/automations/survey-reply`).

**Compuertas comunes** (`client-automations/gates.ts`, en orden): Empleado IA apagado · chat tomado por un asesor ·
IA en pausa · spam · contacto del equipo · excluido, revocó, bloqueado o spam · **franja legal** · vía conectada ·
ventana de 24 h (fuera, solo plantilla aprobada: el seguimiento usa `seguimiento_cliente`, §7.1; la encuesta
queda `window_closed`) · modo prueba · tope de mensajes sin que el cliente escriba (Configuración › Bandeja).
La franja y el tope **aplazan** (reintento cada 10 min); el resto deja el motivo y no reintenta.

| # | Automatización | Qué hace | Prueba |
|---|---|---|---|
| A1 | Seguimiento único de clientes fríos (`cold_followup`, `days` 1–14, 2 por defecto) | Último mensaje nuestro, entre `days` y `days + 7` días, ≥ 2 mensajes del cliente, lead no cerrado, sin visita activa. La IA decide si hubo intención real (`send: false` → `no_intent`) y redacta UN mensaje no insistente. Marca `conversations.context.cold_followup`; si responde, vuelve el flujo normal. IA caída → `ai_failed` | `cold-followup.int`, pytest |
| A2 | Confirmación «Sí, voy» / «Reprogramar» (`offer_reschedule`) | Es el MISMO recordatorio con confirmación. QR = menú numerado; API oficial dentro de 24 h = botones; fuera, plantilla SÍ/NO. «Sí, voy» → `client_confirmation = confirmed`. «Reprogramar» → `reschedule_requested`: no salen más recordatorios de esa hora, el asesor recibe aviso y el Empleado IA ofrece horarios (`reprogramar_cita`). Texto libre: la IA (`confirmar_asistencia` / `reprogramar_cita`) | `visit-survey-confirm.int`, pytest |
| A3 | Encuesta después de la visita (`visit_survey`, `delay_hours` 1–48, 2 por defecto) | Cita `completed` de los últimos 3 días; una por cita (`visit_surveys`). Menú 1–5 válido 48 h; número, emoji o texto se resuelven sin IA. Comentario opcional hasta 2 h después. Resultados en `GET /v1/dashboard/reports` › `surveys` | `visit-survey-confirm.int`, `survey-summary.test` |

### 7.1 Seguimiento por la API oficial: plantilla `seguimiento_cliente`

Por QR el seguimiento es el texto de la IA. Por la API oficial, fuera de 24 h, `clientAutomationGate` recibe
`template: 'seguimiento_cliente'`: si en `whatsapp_channels.templates_state` de la vía está **`approved`**, sale la
plantilla (MARKETING; botones «Sí, cuéntame» / «Ya no busco») tras las mismas compuertas y tras la IA (que sigue
decidiendo; su texto no sale). Sin aprobar → `window_closed`, sin reintento. Respuestas
(`client-automations/followup-reply.ts`): «Ya no busco» = baja `opt_out` (`lead.no_contact`); «Sí, cuéntame» =
sigue la conversación. Twilio no tiene plantilla para esto. Pruebas: `cold-followup-template.int`, `template-specs.test`.

**Administrador (una vez por línea oficial):** Conectores › Canales › WhatsApp › vía de Meta › **Plantillas** ›
**«Crear las que faltan»**; Meta la revisa y «Actualizar» muestra el estado. Meta cobra cada plantilla MARKETING entregada.

## 8. Ley 2300: inventario de mensajes proactivos y su guardián

Proactivo = lo que la plataforma le escribe al cliente sin que él acabe de escribir. Franja
(`messaging/contact-hours.ts`, tabla en `contracts/contact-hours.ts`; Ley 2300 de 2023, art. 3): lun–vie
7:00–19:00, sáb 8:00–15:00, nunca domingos ni festivos de Colombia, hora de la inmobiliaria. Topes: 2 por cliente
al día y 3 por cita. Baja: fila en `excluded_contacts` (`opt_out` = «no me escriban más», solo frena proactivos;
`manual`, `revocation`, `suppression`) buscada por TODAS las identidades del cliente (`messaging/no-contact.ts`).

| Fuente | Guardián | Fuera de franja | Con la baja | Prueba |
|---|---|---|---|---|
| Recordatorio 24 h / final y confirmación | `reminder-plan.ts` + `claimClientNotice` | se planea dentro de la franja; si no cabe, no sale y el asesor lo sabe | no sale, asesor avisado | `reminders.int`, `reminder-matrix.int` |
| Aviso de un cambio de cita hecho por equipo o propietario | `notifyClientGuarded` | **se reprograma** a la siguiente hora permitida (`client-notice-deferred`) | no sale | `ley-2300-proactivos.int` |
| Seguimiento de clientes fríos | `clientAutomationGate` | se aplaza | no sale, anotado | `cold-followup.int`, `ley-2300-proactivos.int` |
| Encuesta después de la visita | `clientAutomationGate` | se aplaza | no sale, anotado | `visit-survey-confirm.int` |
| Reintento (`pending_messages`) de esas automatizaciones | `client-automations/retry-guard.ts` | se reprograma sin gastar intento | queda muerto | `ley-2300-proactivos.int` |
| Primer mensaje / reapertura pedidos al copiloto | `copilot/actions/new-chat.ts`, `chats.ts` | no se envía; queda listo | excluidos bloqueados | `copilot/chats.int` |

Fuera del inventario: respuestas a lo que el cliente escribió (también las tardías), avisos al EQUIPO y al
PROPIETARIO. Lo que escribe una persona desde la Bandeja pasa por la baja y los topes, no por la franja.

La baja la marca el Empleado IA cuando el cliente la pide en cualquier idioma (`actualizar_lead(no_contactar=true)`
→ `update-lead` con `no_contact`: fila `opt_out`, nota y auditoría `lead.no_contact`; `apps/ai/agent/assistant/core.py`).
«No me escriban más» literal entra antes por la revocatoria determinista de la Ley 1581 (además deja de responder).
