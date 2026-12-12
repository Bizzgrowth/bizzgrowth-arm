# Copiloto por llamada de WhatsApp

> **En corto:** el equipo **llama por WhatsApp** al copiloto y le pide lo mismo que por chat. Solo el equipo, **nunca clientes**; número
> del equipo + **PIN**; cambios con un **«sí» hablado**; tope de minutos; al colgar, resumen por WhatsApp. Son llamadas de WhatsApp, no a
> un número telefónico. Se enciende cuando se conectan la API oficial de WhatsApp con llamadas y ElevenLabs (lista en §7).

## 1. Documentación oficial en la que se basa

- **WhatsApp Business Calling API** ([doc](https://developers.facebook.com/docs/whatsapp/cloud-api/calling)): llamadas VoIP entrantes con señalización por Graph API + webhooks (`field: calls`) y audio
  WebRTC o SIP. Requiere número en **Cloud API**, límite de mensajería ≥ 2.000/día y «Permitir llamadas»; las que inicia el usuario son gratis.
- **ElevenLabs Agents + WhatsApp** ([doc](https://elevenlabs.io/docs/eleven-agents/whatsapp)): canal **nativo**: se importa la cuenta de WhatsApp Business y se asigna un agente que contesta las
  llamadas (mensajes apagados con «Enable messaging»). `system__caller_id` = id de quien llama. Un número que ya usa otro proveedor no se puede importar. Costo del orden de USD 0,08 por minuto.
- **Herramientas del agente**: webhooks («server tools») con cabeceras secretas y parámetros ligados a variables de sistema que el modelo no escribe (`system__conversation_id`, `system__caller_id`,
  `system__called_number`, `system__conversation_history`). **Post-llamada** (`post_call_transcription`): firma `ElevenLabs-Signature: t=<unix>,v0=<hex>` = HMAC-SHA256(secreto, `t.cuerpo`).
- **Línea por QR (Evolution / Baileys)**: emite el evento `call`; solo puede **rechazar** (`rejectCall`) y mandar un texto.

## 2. Decisión de arquitectura

Número de WhatsApp en la API oficial, importado en el canal NATIVO de ElevenLabs (solo llamadas); ESTE servidor decide todo por herramientas.

```
Persona del equipo ──llamada de WhatsApp──▶ Número del copiloto (Cloud API, «Permitir llamadas»)
                                                  │ (Meta ↔ ElevenLabs: señalización + audio WebRTC)
                                                  ▼
                                    Agente de ElevenLabs (voz, solo habla)
     webhook de inicio ─┐   herramienta «pin» ─┐   herramienta «copiloto» ─┐   al colgar (HMAC) ─┐
                        ▼                      ▼                           ▼                     ▼
             /webhooks/voice/elevenlabs/<id>/init · /tools/pin · /tools/copiloto · /post-call
                        │
                        ▼
     modules/copilot-voice  ──▶  NÚCLEO DEL COPILOTO DE TEXTO (runCopilotTurn: consultas, propuestas,
                                 SÍ, permisos del rol, RLS, auditoría, traza)  ──▶  WhatsApp (resumen)
```

Un puente propio o Meta SIP → ElevenLabs exigen servidores de medios o SIP (§8). Se recomienda un número APARTE solo para el equipo: no se publica y el servidor no le da NADA a quien no es del equipo
(§3). Usar el número del negocio exigiría migrarlo a la API oficial (deja de funcionar por QR).

## 3. Seguridad (en el servidor, re-verificada en CADA herramienta, sin caché)

1. **Autenticación de los webhooks**: inicio y herramientas con la cabecera `x-copilot-voice-secret` (32 bytes al azar por inmobiliaria, cifrado AES-GCM en la base, comparado en tiempo constante);
   post-llamada con la firma HMAC de ElevenLabs. Sin secreto, de otra inmobiliaria o con firma inválida o vencida → **401** sin tocar nada.
2. **Quién llama**: `system__caller_id`. Debe ser una persona del copiloto **encendida**, con su WhatsApp **conectado** y ese celular, y usuario vinculado activo (`authorizedMember`), y la llamada
   debe entrar por el `phone_number_id` configurado. Si no: frase fija «Esta línea es solo para el equipo de la inmobiliaria. Hasta luego.» y `colgar: true`; sin IA, sin datos, sin guardar texto.
3. **PIN personal** (4–6 dígitos; nunca obvios como 1234 o 0000), guardado como HMAC-SHA-256. **3 fallos seguidos → bloqueo de 15 min**, se cuelga, queda auditado (`copilot_voice.pin_locked`) y le
   llega un WhatsApp. Sin PIN verificado, ninguna consulta; en la transcripción guardada el PIN queda tachado.
4. **Interruptores con efecto inmediato**: copiloto general, «Llamadas de voz» y persona.
5. **Topes**: minutos del mes (cuenta TODA llamada, también las rechazadas) con **aviso** al llegar al % configurado y **corte** al llegar al tope (las herramientas responden la frase y `colgar:
   true`); máximo por llamada, también en el agente (§6).
6. **«Sí» hablado**: un cambio se propone con el MISMO resumen del chat (dicho sin símbolos) y solo se ejecuta si el agente manda «sí» **y** lo último que la persona dijo según
   `system__conversation_history` es un sí claro. «No» cancela.
7. **Clientes nunca**: en la línea por QR toda llamada se rechaza; a una persona del equipo se le escribe a dónde llamar; a un cliente, nada (§5).

## 4. Paridad con el copiloto de texto

`modules/copilot-voice/turn.ts` mete el pedido en el **mismo** `runCopilotTurn` como un mensaje del chat directo de la persona (`directo:<persona>`, id `llamada:<llamada>:<n>`), con la línea por QR
envuelta en un `Proxy` cuyo `sendText` CAPTURA la respuesta para devolverla al agente. Así consultas, acciones, propuestas, SÍ, permisos del rol real, RLS, auditoría y traza son los del chat. Lo largo
o con enlaces se dice resumido y se manda completo por WhatsApp; las fotos llegan por WhatsApp.

## 5. Al colgar, Bandeja y la línea por QR

- **Bandeja › Copiloto**: una tarjeta por llamada y los pedidos marcados «en llamada».
- **Post-llamada** (`finish.ts`): cierra la llamada (duración, transcripción con el PIN tachado), **cancela** lo que quedó sin confirmar y manda **una vez** el resumen por WhatsApp (qué pidió, qué
  cambió, qué no y los minutos del mes). Idempotente.
- **Línea por QR**: con «Rechazar las llamadas a la línea por QR» (encendido por defecto) la instancia rechaza TODA llamada (`rejectCall`, al guardar). A una persona del copiloto encendida se le
  escribe a qué número llamar (un aviso cada 2 min); a cualquier otra, nada.

## 6. Configurar el agente en ElevenLabs

1. **Agents › Create agent** (en blanco). Idioma **español**, voz elegida, el LLM más rápido disponible (solo conversa; el razonamiento lo hace el copiloto), herramienta de sistema **End call** y
   **Max conversation duration** = «Máximo por llamada».
2. **First message**: `{{saludo}}`. Variables dinámicas por defecto (si no llega el webhook de inicio): `saludo` = «Hola, soy el copiloto. Para empezar, dime tu PIN.», `autorizado` = `si`, `nombre` y
   `minutos_restantes` vacías.
3. **System prompt**:
   > Eres el copiloto por voz del equipo de una inmobiliaria. Hablas en español de Colombia, corto y cordial. Si `{{autorizado}}` es «no», di solo el saludo y cuelga con end_call. Lo primero es el PIN: cuando la persona lo diga, llama a la herramienta `pin` con los dígitos. Después, por CADA cosa que pida llama a la herramienta `copiloto` con su pedido en sus palabras; nunca respondas datos de memoria ni inventes. Lee la `respuesta` tal cual, de forma natural. Si la respuesta propone un cambio y pide confirmar, espera a que la persona hable: si dice que sí, llama a `copiloto` con pedido exactamente «sí»; si dice que no, con «no». Nunca digas «sí» por ella. Si la herramienta devuelve `colgar: true`, di la respuesta y cuelga con end_call. No repitas el PIN en voz alta.
4. **Security › «Fetch initiation client data from webhook»**: URL «Webhook de inicio» del panel y cabecera `x-copilot-voice-secret` (como *secret* del workspace).
5. **Tools › Add tool › Webhook** (dos), POST, cabecera `x-copilot-voice-secret`, tiempo de respuesta 20 s:
   - **`pin`** (`…/tools/pin`): `conversation_id`, `caller_id` y `called_number` ← variables de sistema; `pin` lo llena el modelo.
   - **`copiloto`** (`…/tools/copiloto`): las mismas 3 variables más `historial` ← `system__conversation_history`; `pedido` lo llena el modelo (para confirmar exactamente «sí», para cancelar «no»).
   - Respuesta de ambas: `{ "respuesta": "…", "colgar": false }`.
6. **Channels › WhatsApp › Import account**: el número del copiloto; asignar el agente; **apagar «Enable messaging»**.
7. **Settings › Webhooks**: webhook **post-call transcription** a la URL «Al colgar», con HMAC; copiar su secreto al panel. No activar el de audio.
8. En el panel: **Probar** y una llamada real (PIN incorrecto y correcto, una consulta, un cambio con «sí», colgar: debe llegar el resumen).

## 7. Lo que hay que tener para encenderlo

| # | Qué | Dónde |
|---|---|---|
| 1 | **Número de WhatsApp en la API oficial** (recomendado uno nuevo, solo equipo) con «Permitir llamadas», verificación del negocio y límite de mensajería ≥ 2.000/día; su `phone_number_id` y el número en formato +57… | Meta Business / WhatsApp Manager |
| 2 | **Cuenta de ElevenLabs** con minutos de agentes y una **clave API** con permiso de agentes | ElevenLabs › API keys → Configuración › Integraciones › ElevenLabs |
| 3 | **Voz** elegida y el agente creado según §6 → su **ID** (`agent_…`) | ElevenLabs › Agents |
| 4 | **Tope de minutos al mes**, máximo por llamada y % de aviso | Panel › Llamadas de voz |
| 5 | Secreto del **webhook post-llamada** | ElevenLabs › Settings › Webhooks → panel |
| 6 | **PIN** de cada persona que podrá llamar | Panel › Quién puede llamar |
| 7 | La API publicada con HTTPS (`API_PUBLIC_URL`) | — |

Mientras falte algo, la sección del panel lo dice paso a paso y las llamadas quedan apagadas.

## 8. Alternativa: puente propio con el MISMO número del negocio

Migrar el número a la API oficial, recibir el webhook `calls` (Graph), rechazar sin IA a quien no es del equipo y, para el equipo, `pre_accept`/`accept` con un servidor WebRTC propio que haga de
puente con ElevenLabs. `integrations/voice/types.ts` (`VoiceAgentProvider`) y `copilot-voice` no dependen del canal: sería un adaptador nuevo.

## 9. Código, datos y pruebas

- API: `modules/copilot-voice/` (`hooks.ts` webhooks, `calls.ts` sesión/PIN/topes, `turn.ts` puente al núcleo, `finish.ts` al colgar, `qr-calls.ts` línea QR, `settings.ts` / `pins.ts` / `routes.ts`
  panel, `usage.ts`, `secrets.ts`, `voice-text.ts`, `history-calls.ts`); `integrations/voice/` (interfaz, ElevenLabs y un proveedor falso); `integrations/whatsapp/evolution-calls.ts`.
- Tablas `copilot_voice_settings`, `copilot_voice_pins`, `copilot_voice_calls` (RLS solo administradores; sin borrado). Rutas (`settings:manage`): `GET|PUT /v1/tenant/copilot/voice`, `POST …/test`,
  `POST …/tool-secret`, `PUT|DELETE …/members/:id/pin`. Web: `features/copilot/voice-*.tsx`, `inbox/copilot/copilot-call-card.tsx`.
- Pruebas (simulador `tests/support/voice-call.ts`): `apps/api/tests/modules/copilot-voice/`, `tests/integrations/voice/`, `packages/contracts/tests/copilot-voice.test.ts`,
  `apps/web/tests/features/copilot/voice-calls.test.tsx`.
