# Flujo del Empleado IA (cliente por WhatsApp)

Todo mensaje de un cliente sigue este camino. El webhook responde de inmediato y el resto corre en
trabajos de pg-boss. Antes de gastar IA se filtran duplicados, grupos, equipo, spam, abuso y pausas.
Después se espera a que el cliente termine de escribir y se responde una sola vez, con el candado del
contacto puesto. Código: `apps/api/src/modules/messaging/pipeline/` y `apps/ai/agent/engine/`.

## 1. Entrada y enrutador

```mermaid
flowchart TD
  wh["Webhook del proveedor<br/>Evolution · Meta · Twilio"] --> firma{"¿Firma válida?"}
  firma -- no --> r401["401, nada se guarda"]
  firma -- sí --> cola["200 inmediato + cola whatsapp-inbound"]
  cola --> dup{"¿Ya llegó?<br/>inbound_dedup canal:mensaje<br/>o mismo número por otra vía"}
  dup -- sí --> fin1["Descartar"]
  dup -- no --> reac{"¿Reacción o borrado?"}
  reac -- "sí, en chat del copiloto" --> copR["Copiloto: confirmar o cancelar"]
  reac -- sí --> fin1
  reac -- no --> grupo{"¿Grupo?"}
  grupo -- "sí, grupo del copiloto" --> cop["Flujo del copiloto"]
  grupo -- "sí, otro grupo" --> bgr["Bandeja › Grupos<br/>sin IA y sin lead"]
  grupo -- no --> miembro{"¿Persona del equipo<br/>vinculada al copiloto?"}
  miembro -- sí --> cop
  miembro -- no --> propio{"¿Mensaje propio<br/>desde el celular de la línea?"}
  propio -- "sí, #ia" --> cmd["Comando del equipo"]
  propio -- sí --> eco["Se guarda como del asesor<br/>pausa: agent_reply o human_started"]
  propio -- no --> excl{"¿Excluido, bloqueado<br/>o en lista de spam?"}
  excl -- sí --> solo["Solo registrar"]
  excl -- no --> guardar["Guardar medio privado · audio: stt propio → nube ·<br/>foto: descripción con visión · lead y mensaje"]
  guardar --> prot(["Protección antes de la IA"])
```

## 2. Protección antes de la IA

```mermaid
flowchart TD
  ini(["Mensaje de cliente guardado"]) --> on{"¿Empleado IA encendido<br/>en este negocio?"}
  on -- no --> solo["Solo registrar"]
  on -- sí --> pausa{"¿Chat en pausa?<br/>tomado · respondió un asesor ·<br/>escalación abierta · manual"}
  pausa -- sí --> aviso["Aviso al asesor<br/>máx. 1 cada 10 min"]
  pausa -- no --> spam{"Spam en tres bandas"}
  spam -- "evidente" --> marca["Pausa por spam, sin escalar<br/>Bandeja › Spam · fuera de métricas"]
  spam -- "dudoso" --> pista["Pista para la IA<br/>puede usar marcar_spam"]
  spam -- "limpio o cliente real (veto)" --> abuso
  pista --> abuso{"Antiabuso<br/>otro bot · repetido · sin sentido ·<br/>ráfaga · tope de costo"}
  abuso -- "señal de máquina" --> pab["Pausa + nota + escalación<br/>assistant_paused<br/>1.ª pausa por bot: reanuda en 10 min"]
  abuso -- no --> ventana["Ventana de escucha<br/>8 s de silencio · hasta 20 s si escribe ·<br/>tope 45 s · espera adjuntos"]
  ventana --> lock{"¿Candado del contacto libre?<br/>advisory lock"}
  lock -- no --> re3["Reintentar en 3 s"]
  re3 --> lock
  lock -- sí --> pausa2{"¿Sigue sin pausa?"}
  pausa2 -- no --> solo
  pausa2 -- sí --> turno(["Turno de IA"])
```

## 3. Turno de IA, autorrevisión y envío

```mermaid
flowchart TD
  ctx["API arma el contexto: configuración publicada,<br/>perfil y memoria del lead, citas, RAG ya buscado,<br/>pistas, herramientas permitidas, cadena de proveedores"] --> run["POST /agent/run"]
  run --> plan["Plan sin llamada extra:<br/>todo lo que pidió el cliente"]
  plan --> loop{"Ciclo de herramientas<br/>máx. 4 rondas"}
  loop -- "pide herramienta" --> gw["API valida tenant, permiso y Zod<br/>/internal/bot/*"]
  gw --> loop
  loop -- "borrador listo" --> forz{"¿Falta algo obligatorio?<br/>escalar · cita · buscar ·<br/>inventó inventario · vacío"}
  forz -- sí --> re1["Un reintento forzado"]
  re1 --> rev
  forz -- no --> rev{"Autorrevisión<br/>¿respondió todo, con datos de herramientas?"}
  rev -- falla --> rev1["Una corrección sin herramientas"]
  rev1 --> filtro
  rev -- ok --> filtro["Conserva el texto junto a herramientas<br/>+ filtro IA: fuera de rol · fuga de prompt"]
  filtro --> sup{"¿El cliente escribió mientras pensaba<br/>y el turno es rehacible?"}
  sup -- sí --> rq["Superseded: descartar<br/>y reencolar en 1 s"]
  sup -- no --> sinr{"¿sin_respuesta?"}
  sinr -- sí --> fin["No se envía nada"]
  sinr -- no --> prov{"¿Falló la IA?<br/>proveedores caídos · sin saldo · plazo"}
  prov -- sí --> caida["Nada al cliente<br/>escalación + aviso a soporte"]
  prov -- no --> priv["Aviso de privacidad<br/>si es el primer mensaje"]
  priv --> fapi["Filtro de la API: datos privados,<br/>frases prohibidas, marcadores"]
  fapi --> vac{"¿Quedó vacío?"}
  vac -- sí --> cont["Mensaje de contingencia + escalación"]
  vac -- no --> red{"¿Dijo 'ya avisé' o 'ya escalé'<br/>sin herramienta?"}
  red -- sí --> cre["La API crea la escalación"]
  red -- no --> env
  cre --> env["Enviar partes: texto o voz ElevenLabs<br/>+ menú: botones o lista en Meta,<br/>lista numerada por QR"]
  env --> ok{"¿Entregado?"}
  ok -- no --> pend["3 reintentos y luego pending_messages<br/>1 · 2 · 4 · 8 · 16 min → dead"]
  ok -- sí --> efx["Efectos por outbox:<br/>cita → avisos · escalación → avisos"]
```

## 4. Vigilante de respuesta

```mermaid
flowchart LR
  cron["reply-watchdog<br/>cada minuto"] --> busca{"¿Último mensaje del cliente sin procesar,<br/>más viejo que tope + 60 s y menor de 6 h?<br/>sin grupos, copiloto ni pausas"}
  busca -- no --> nada["Nada"]
  busca -- "sí, primera vez" --> retry["Reintentar el turno una vez"]
  busca -- "sí, ya reintentado" --> alerta["Escalación alta visible<br/>+ aviso a soporte: Fallas de la IA"]
```

Herramientas del Empleado IA (`apps/ai/tools/declarations.py`): `buscar_propiedades`, `ver_propiedad`,
`info_inmobiliaria`, `actualizar_lead`, `consultar_disponibilidad`, `solicitar_cita`, `reprogramar_cita`,
`cancelar_cita`, `confirmar_asistencia`, `consultar_historial`, `enviar_media`, `ofrecer_opciones`,
`crear_escalacion`, `pausar_conversacion`, `marcar_spam`, `sin_respuesta`. El conocimiento (RAG) no es una
herramienta: llega ya buscado en el contexto. Pruebas de calidad: [QA](../proceso/QA-EMPLEADO-IA.md) · reglas editables: [ASISTENTE-CONFIGURABLE](../arquitectura/ASISTENTE-CONFIGURABLE.md).
