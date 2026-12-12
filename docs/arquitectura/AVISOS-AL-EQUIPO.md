# Avisos al equipo: resumen diario, demanda insatisfecha y cliente caliente

> **En corto:** tres avisos automáticos para el equipo, sin IA (consultas + plantilla, costo cero), APAGADOS por defecto y
> configurables en Configuración › Notificaciones › «Resúmenes y alertas al equipo» (solo admin). Salen por los destinos del
> equipo ya registrados (grupo de WhatsApp, celulares o correos).

Código: `apps/api/src/modules/team-reports/` · contratos `packages/contracts/src/team-reports.ts` · panel
`apps/web/src/features/team-reports/` · trabajo `team-reports` (pg-boss, cada 5 min) · migraciones `0510`/`0511`.

## 1. Resumen diario

- **Contenido:** clientes nuevos de 24 h, citas de hoy y mañana, chats esperando respuesta (> 10 min), escalaciones abiertas (y críticas) y visitas de hoy (máx. 8). `daily-data.ts` + `daily-text.ts`.
- **Cuándo:** a la hora y los días elegidos, en la **zona horaria de la inmobiliaria** (`schedule.ts`); si el servidor se atrasa, sale dentro de las 3 h siguientes. Una vez por día local (reclamo atómico en `team_report_sends`). Con todo en cero no se envía, salvo «Enviarlo aunque no haya novedades».
- **Destinatarios:** ids de `ai_alert_targets` de la inmobiliaria (uno ajeno o borrado = 400 sin decir cuál). Encenderlo exige al menos un destino y un día.

## 2. Demanda insatisfecha

La pasarela (`/internal/bot/search-properties`) guarda en `assistant_property_searches` los CRITERIOS de cada búsqueda real del Empleado IA (operación, tipo, ciudad, zona, habitaciones, rango de precio), el total de resultados y la conversación; sin texto libre ni datos personales (no cuentan el chat de prueba ni «ver más»). `demand-group.ts` agrupa sin IA las búsquedas con `fewResultsMax` resultados o menos (por defecto 2) por operación + tipo + ciudad/zona + habitaciones + tope de precio, contando **clientes** (conversaciones distintas). Se ve en la tarjeta «Lo que piden y no hay» del Dashboard (`GET /v1/team-reports/demand`, `dashboard:read`) y, si se activa, una vez por semana en el resumen diario.

## 3. Cliente caliente

- **Señales (datos, nunca regex del chat):** pidió visita o agendó (`lead_signals.visit_request` o cita), preguntó por crédito (`lead_signals.financing`), escribió en N días distintos, vio N propiedades distintas (`lead_property_views`). Las dos primeras las decide la IA con `actualizar_lead(senal_interes=…)`.
- **Umbral configurable:** señales necesarias (1–4, por defecto 2), ventana (7 días), «volvió a escribir» (3 días) y «varias propiedades» (3). Candidatos: leads con actividad en los últimos 30 min.
- **A quién:** al asesor asignado; sin asesor, a los destinos elegidos o, sin elegir, a los del tema «atención» o al administrador. La misma alerta del mismo lead no sale en 24 h (`team_report_sends` `hot_lead`).

## 4. Seguridad y permisos

`GET/PUT /v1/team-reports/settings` y `POST /v1/team-reports/preview`: `settings:manage`. `GET /v1/team-reports/demand`: `dashboard:read` (agregado, sin datos personales). RLS (`0511`): `team_report_settings` la leen los miembros y la escribe el admin; `team_report_sends` solo la lee el admin; `assistant_property_searches` y `lead_signals` las escriben los roles de escritura y las leen los miembros. Los cambios se auditan (`team_reports.updated`). Es comunicación interna: no aplica la franja de la Ley 2300.

Pruebas: `apps/api/tests/modules/team-reports/` y la señal de interés en `apps/ai/tests/`.
