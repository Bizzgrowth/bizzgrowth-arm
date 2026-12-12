# Proveedores de IA, cadena de respaldo, gasto y avisos

> **En corto:** proveedores de IA elegidos desde el panel, cadena de respaldo verificada, gasto por modelo y avisos cuando la IA falla (al cliente no se le envía nada).
> **Diagrama:** [secuencia de falla de proveedor](../diagramas/secuencias.md#e-falla-del-proveedor-de-ia-y-aviso-a-soporte)
El servicio de IA (`apps/ai`) recibe la cadena y prueba los eslabones; este documento cubre la API y el panel.
Proveedores: DeepSeek, OpenAI, Anthropic y Gemini. Claves, cadena, modelos, precios y destinos de avisos se
gestionan en `/plataforma/ia`; sin ninguna clave (panel o variables de `apps/ai`) el asistente no responde.
`AI_PROVIDER=bridge` (respuestas por archivos en `AI_BRIDGE_DIR`) solo sirve con `ENV=development` o `test`.

## 1. Quién y dónde

- La IA la **paga la plataforma**: proveedores, claves, cadena y precios los edita solo el superadministrador
  (`/platform/ai/*`, permisos `platform:ai:read` / `platform:ai:manage`; para otro actor, el mismo 404 que una
  ruta inexistente). No hay cadena ni claves por inmobiliaria.
- Los avisos de falla tienen destinos de la plataforma y de cada inmobiliaria (Configuración › Notificaciones,
  `settings:manage`).

## 2. Datos

Esquema: `apps/api/src/db/schema/ai-providers.ts` y `ai-alerts.ts`.

| Tabla | Qué guarda |
|---|---|
| `ai_providers` | Por proveedor: clave cifrada (AES-256-GCM con `APP_ENCRYPTION_KEY`), últimos 4 caracteres, encendido y última verificación. RLS forzada sin políticas: solo `app_admin` |
| `ai_routing` | La cadena: posición 1 = principal, 2–4 = respaldos (proveedor + modelo). Sin filas = la IA usa sus variables de entorno |
| `ai_model_prices` | USD por 1M de tokens (entrada, entrada en caché, salida), fuente y fecha; un precio sin verificar queda en NULL |
| `ai_usage_daily`, `ai_usage_turns` | Tokens y turnos (con respaldo, sin responder) por inmobiliaria, día, origen, proveedor y modelo; intentos del turno (solo cifras), en la misma transacción |
| `ai_alert_targets` | Destinos de avisos: correo, celular (E.164) o grupo de WhatsApp (`…@g.us`); `tenant_id` NULL = de la plataforma |
| `platform_ai_alerts`, `ai_failure_incidents` | Minutos entre avisos del mismo tipo (5–240, 15 por defecto) y deduplicación de fallas abiertas |

## 3. Proveedores en vivo (`modules/ai-providers/catalog.ts`)

Direcciones oficiales y fijas (no hay direcciones libres). Listan modelos con la clave (Bearer, `x-api-key` o
`x-goog-api-key`, nunca en la URL); solo DeepSeek ofrece saldo (`GET /user/balance`, al abrir el panel y cada 60 s).

- Poner o cambiar una clave = validarla en vivo (listar modelos) ANTES de guardarla; si el proveedor la rechaza,
  no se guarda y el error no incluye el texto del proveedor.
- Que un proveedor LISTE un modelo no significa que responda: se descartan los que no conversan por texto
  (`GEMINI_NOT_CHAT`, `OPENAI_NOT_CHAT`; imagen, voz, embeddings…) y cada uno se prueba con una llamada mínima
  (de 5 en 5, plazo 8 s) al conectar la clave y al actualizar (`?refresh=true`; caché de 5 min). Los no disponibles salen deshabilitados con su
  motivo; si no se pudo verificar (plazo, red, 429, 5xx) se puede elegir y se reprueba al guardar. Los modelos de
  imagen se eligen aparte (`PUT /platform/ai/image-routing`). Ver `INTEGRACIONES.md` §20.
- Quitar una clave saca sus eslabones; apagar un proveedor lo salta. Guardar la cadena (`PUT /platform/ai/routing`)
  valida cada eslabón y vuelve a probar el modelo: si no responde, 400 y no se guarda.
- Todo cambio se audita (`ai_provider.*`, `ai_routing.updated`, `ai_price.updated`), sin la clave.

## 4. Turno del asistente

`assistant/agent-request.ts` y `messaging/memory.ts` añaden `llm: {chain: [{provider, model, api_key,
base_url: null}]}` (`ai-providers/chain.ts`): claves descifradas que solo viajan por la red interna API → IA y
nunca se registran; caché de 30 s invalidada por la consola. Eslabones apagados o sin clave utilizable se
saltan; sin eslabones → `llm: null`.

## 5. Gasto (`GET /platform/ai/spend`, `modules/ai-providers/spend.ts`)

Parámetros: `from`/`to`, `bucket` `day|week|month|year` y filtros `provider`, `model`, `tenantId`; devuelve
totales, serie y desglose. El costo se calcula al leer (`tokens_in` incluye la caché, `tokens_out` el razonamiento):

```
costo = (entrada − caché) × precio de entrada + caché × (precio en caché o el de entrada)
        + salida × precio de salida            (USD por millón)
```

Un modelo sin precio cuenta 0 y sus tokens van en `unpricedTokens`. Cada intento suma a su propio modelo;
«con respaldo» = más de un intento o alguno falló. Revisa los precios sembrados.

## 6. Cuando la IA falla (`modules/ai-alerts`)

**Al cliente no se le envía nada** (ni contingencia ni «un asesor te contactará»).

1. `classify.ts`: falla = sin respuesta o `fallback=true`. Tipos (clave de deduplicación): `rate_limit`, `auth`,
   `providers_down`, `deadline`, `not_configured`, `unavailable`; el motivo lista los intentos fallidos.
2. `messaging/pipeline/reply.ts`: paso `ai_failure` en el monitor, escalación interna alta y `reportAiFailure`.
3. `incidents.ts`: por inmobiliaria y tipo, un aviso YA si no hubo otro en la ventana; el resto lo agrupa el job
   `ai-failure-alerts` (cada minuto). Al volver la IA llega «volvió a responder». El reclamo es un UPDATE
   condicionado (sin duplicados entre réplicas).
4. `deliver.ts`: destinos activos, leídos en cada aviso. Correo con el mailer (sin SMTP → `not_configured`);
   celulares y grupo por el número conectado vía Evolution (sin vía → `no_channel`). Es comunicación interna:
   no aplica la franja de la Ley 2300.
5. Texto (`messages.ts`): sin datos del cliente («La IA de Inmobiliaria Horizonte no respondió 3 mensajes
   (15:02–15:10)») + intentos fallidos + enlace a la Bandeja.
6. Destinos: agregar, editar, encender/apagar, «Enviar prueba» y borrar (auditoría `ai_alert_target.*`); los grupos
   salen de `GET /v1/tenant/ai-alerts/groups`.

## 6 bis. Copiloto y ayudas al equipo

`POST /copilot/run` (`apps/ai/agent/copilot.py`) usa la MISMA cadena y devuelve una intención JSON que la API
valida (origen `copilot`); si la IA no responde, `ai_unavailable` y no se cambia nada (`COPILOTO.md`).
`/inbox/suggest-reply` y `/voice/summary` (`apps/ai/agent/assist/`) usan la misma cadena (orígenes `suggest`,
`copilot`, `media`; `CANALES-Y-BANDEJA.md` §23 y `COPILOTO.md` §12).

## 7. Panel

`/plataforma/ia` (`features/platform/ai`): proveedores, cadena (principal + 3), gasto y avisos. Configuración ›
Notificaciones usa el mismo gestor de destinos (`features/ai-alerts`).
