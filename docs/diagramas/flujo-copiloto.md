# Flujo del copiloto (equipo por WhatsApp)

El equipo consulta y cambia la plataforma desde WhatsApp, en el grupo del copiloto o en chat directo.
Los filtros corren en el servidor y antes de la IA: si un mensaje no pasa, hay silencio total, sin IA y
sin costo. Las consultas se responden al instante con los mismos servicios del panel. Los cambios se
proponen y solo se aplican con el «sí» de quien los pidió, con los permisos de su rol y auditoría.
Código: `apps/api/src/modules/copilot/` y `apps/ai/agent/copilot*.py`. Funciona por la línea QR.

## 1. Del mensaje a la respuesta

```mermaid
flowchart TD
  msg["Mensaje en el grupo del copiloto<br/>o en chat directo"] --> cod{"¿Trae COPILOTO + código?"}
  cod -- sí --> vinc{"Código HMAC vigente, 15 min, un uso<br/>y el número coincide"}
  vinc -- sí --> listo["Vinculado: guarda el LID y envía la ayuda"]
  vinc -- no --> sil["Silencio<br/>tope 5 intentos por persona por hora"]
  cod -- no --> chat{"¿Chat del copiloto de este negocio?"}
  chat -- no --> sil2["Silencio: sin IA ni costo<br/>solo traza copilot_ignored"]
  chat -- sí --> cont{"¿Tiene texto, foto o nota de voz?"}
  cont -- no --> sil2
  cont -- sí --> sw{"¿Copiloto encendido?"}
  sw -- no --> sil2
  sw -- sí --> dir{"¿Le habla al copiloto?<br/>chat directo · mención por número o LID ·<br/>mención escrita · responde a su mensaje"}
  dir -- no --> sil2
  dir -- sí --> aut{"¿Persona autorizada, activa<br/>y con algún nivel?"}
  aut -- no --> sil2
  aut -- sí --> lim{"¿Dentro del límite?<br/>12/min por chat · 6/min por persona"}
  lim -- no --> sil2
  lim -- sí --> voz["Nota de voz → transcripción<br/>si no se entiende, lo dice"]
  voz --> pend{"¿Hay una pregunta '¿a cuál?'<br/>o una propuesta abierta?"}
  pend -- "responde un número" --> elegir["Reconstruye la propuesta<br/>con el elegido"]
  pend -- "sí · no · emoji · reacción" --> conf(["Confirmación"])
  pend -- no --> tope{"Tope diario<br/>150 por persona · 600 por negocio"}
  tope -- excedido --> avisa["Avisa que llegó al tope"]
  tope -- ok --> entrada["Fotos: solo si el pedido habla de fotos<br/>o responde a ellas · memoria corta<br/>8 líneas/30 min grupo · 12/2 h directo"]
  entrada --> ia["POST /copilot/run"]
  ia --> intent{"Intención"}
  intent -- "query" --> q["Consulta con los servicios del panel<br/>citas · clientes · cifras · historial"]
  intent -- "answer" --> preg["Pregunta o respuesta corta"]
  intent -- "show_property · show_photos ·<br/>improve_message" --> show["Muestra ficha, fotos<br/>o mejora el texto"]
  intent -- "platform_only" --> panel["Indica que se hace en el panel"]
  intent -- "actions" --> amb{"¿Nombró el elemento?<br/>¿hay uno solo posible?"}
  amb -- no --> cual["¿A cuál? 1) … 2) …<br/>máx. 8 opciones"]
  amb -- sí --> prop["Propuesta: resumen antes → después<br/>ligada a ese mensaje · vence en 10 min"]
  elegir --> prop
```

## 2. Confirmación y ejecución

```mermaid
flowchart TD
  r(["Respuesta a la propuesta"]) --> quien{"¿Es la misma persona<br/>que pidió el cambio?"}
  quien -- no --> solo["Solo quien pidió ese cambio<br/>lo puede confirmar"]
  quien -- sí --> lig{"¿Ligada al resumen?<br/>en grupo: citándolo ·<br/>en directo: citándolo o justo después"}
  lig -- no --> nueva["Se trata como un pedido nuevo"]
  lig -- sí --> tipo{"¿Qué respondió?"}
  tipo -- "no · cancela · emoji de no" --> canc["cancelled"]
  tipo -- "corrección" --> corr["La anterior queda cancelled<br/>y nace una propuesta nueva"]
  tipo -- "sí · confirmo · emoji o reacción de sí" --> venc{"¿Vencida?"}
  venc -- sí --> exp["expired"]
  venc -- no --> claim{"Reclamo atómico<br/>bloquea negocio y persona,<br/>revisa interruptores y nivel"}
  claim -- "apagado o sin permiso" --> canc
  claim -- "ya resuelta" --> nada["No se aplica dos veces"]
  claim -- ok --> exec["Ejecuta con los servicios del panel<br/>y el rol real del usuario vinculado"]
  exec --> aud["Auditoría: via whatsapp_copilot,<br/>quién, antes y después"]
  aud --> res{"¿Todas las líneas bien?"}
  res -- sí --> ap["applied + resumen del resultado"]
  res -- no --> fa["failed + qué no se pudo"]
```

## 3. Estados de una propuesta (`copilot_actions.status`)

```mermaid
stateDiagram-v2
  [*] --> pending: propuesta guardada
  pending --> applied: sí de la misma persona y ejecución correcta
  pending --> failed: alguna acción falló al ejecutar
  pending --> cancelled: no · copiloto apagado · sin permiso
  pending --> superseded: una corrección o versión nueva la reemplaza
  pending --> expired: venció (trabajo cada 5 min o al confirmar tarde)
  applied --> [*]
  failed --> [*]
  cancelled --> [*]
  expired --> [*]
  superseded --> [*]
```

Una propuesta reemplazada por una corrección queda `superseded` y el trabajo `expire-pending-approvals`
(cada 5 min) cierra como `expired` las pendientes vencidas; el vencimiento también se revisa al confirmar.

Acciones con confirmación (`COPILOT_ACTION_KINDS`, 25): propiedades y fotos, mensajes a clientes,
pausar o reanudar la IA, tomar o soltar un chat, escalaciones, citas (crear, mover, cancelar, confirmar,
realizada, no asistió), estado, asesor y notas del lead, crear lead y editar propietario. Consultas sin
confirmación (`COPILOT_QUERY_KINDS`, 7): citas, clientes, propietarios, historial de cambios, cifras y fichas.

Diseño y reglas: [COPILOTO](../arquitectura/COPILOTO.md) · [COPILOTO-REGLAS](../arquitectura/COPILOTO-REGLAS.md).
