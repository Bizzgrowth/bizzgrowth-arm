# Diagramas de secuencia

Cinco recorridos de punta a punta, con los nombres reales de colas, rutas y tablas. La IA nunca toca la
base: pide herramientas a la API (`/internal/bot/*`), que valida negocio, permiso y esquema.
Los avisos salen por el outbox (`outbox_events`) en la misma transacción del cambio.

## a. Mensaje de un cliente, de punta a punta

```mermaid
sequenceDiagram
  autonumber
  actor C as Cliente
  participant P as Proveedor WhatsApp
  participant API as API (webhook)
  participant Q as pg-boss
  participant W as Worker (api)
  participant DB as PostgreSQL
  participant IA as Servicio ai
  participant STT as stt
  C->>P: texto, audio o foto
  P->>API: POST /webhooks/whatsapp/:provider/:channelId
  API->>API: verifica firma
  API->>Q: whatsapp-inbound
  API-->>P: 200 inmediato
  Q->>W: processInbound
  W->>DB: inbound_dedup (descarta repetidos)
  W->>DB: guarda medio privado, lead y mensaje
  opt audio o foto
    W->>IA: POST /media/transcribe o /media/describe
    IA->>STT: transcripción propia (respaldo: nube)
  end
  W->>W: spam, antiabuso y pausas
  W->>Q: whatsapp-reply (ventana 8/20/45 s)
  Q->>W: processReply con candado del contacto
  W->>DB: contexto, memoria y RAG
  W->>IA: POST /agent/run
  loop hasta 4 rondas
    IA->>W: herramienta /internal/bot/*
    W->>DB: consulta o cambio con RLS
    W-->>IA: resultado
  end
  IA-->>W: respuesta revisada + traza
  W->>W: superseded, filtro de salida, formato
  W->>P: enviar texto, voz o menú
  P-->>C: respuesta única
  W->>DB: assistant_turn_traces y monitor
```

## b. Cambio desde el copiloto con confirmación

```mermaid
sequenceDiagram
  autonumber
  actor E as Persona del equipo
  participant WA as WhatsApp (QR)
  participant API as API · copiloto
  participant IA as Servicio ai
  participant DB as PostgreSQL
  E->>WA: "@línea sube el apto 301 a 450 millones"
  WA->>API: webhook → whatsapp-inbound
  API->>API: filtros: chat, mención, persona, límites
  API->>IA: POST /copilot/run
  IA-->>API: intención actions: edit_property
  API->>DB: busca el inmueble (si hay varios: ¿a cuál?)
  API->>DB: copilot_actions = pending (vence en 10 min)
  API->>WA: resumen antes → después
  WA-->>E: "Precio: 420 → 450 millones. ¿Confirmas?"
  E->>WA: "sí" citando el resumen, emoji o reacción
  WA->>API: webhook
  API->>DB: reclamo atómico (solo si sigue pending)
  API->>DB: updateProperty con el rol del usuario vinculado
  API->>DB: audit_log via whatsapp_copilot
  API->>DB: copilot_actions = applied
  API->>WA: "Listo: precio actualizado"
```

## c. Ingesta y consulta del conocimiento (RAG)

```mermaid
sequenceDiagram
  autonumber
  actor A as Administrador
  participant API as API
  participant ST as storage
  participant DB as PostgreSQL + pgvector
  participant IA as Servicio ai
  participant W as Turno del cliente
  A->>API: POST /v1/documents (PDF, TXT o MD, máx. 10 MB)
  API->>ST: guarda el archivo
  API->>DB: documents = pending + outbox document.uploaded
  DB-->>API: outbox-dispatch → processDocument
  API->>API: extrae el texto (unpdf)
  API->>IA: POST /chunk (1000 caracteres, solape 150)
  API->>IA: POST /embeddings (lotes de 64, 1536 dimensiones)
  API->>DB: borra fragmentos viejos e inserta nuevos en la misma transacción
  API->>DB: documents = ready
  Note over A,DB: El interruptor visible_to_bot decide si la IA lo usa (efecto inmediato)
  W->>API: retrieveKnowledge(mensaje + perfil)
  API->>IA: embedding de la consulta
  API->>DB: similitud coseno > umbral (0,65 · 0,50 · 0,40), top_k 3
  API->>API: oculta datos internos y privados, tope 2000 caracteres
  API-->>W: rag_context para /agent/run
```

## d. Agendamiento con avisos (cliente, equipo y propietario)

```mermaid
sequenceDiagram
  autonumber
  actor C as Cliente
  participant IA as Servicio ai
  participant API as API · bot-gateway
  participant DB as PostgreSQL
  participant OB as Outbox
  actor T as Equipo / asesor
  actor PR as Propietario
  C->>IA: "¿Puedo ver la casa el jueves a las 3?"
  IA->>API: consultar_disponibilidad → get-free-slots
  API->>DB: propietario ∩ asesor − citas − bloqueos − festivos
  API-->>IA: franjas libres reales
  IA->>API: solicitar_cita → create-appointment
  API->>DB: candado de agenda + insert (EXCLUDE por asesor y por inmueble)
  alt hora tomada
    API-->>IA: 409 SLOT_TAKEN con alternativas
  else creada
    API->>DB: cita scheduled, confirmed o pending_approval
    API->>OB: appointment.created
    API-->>IA: cita + plan de recordatorios
    IA-->>C: confirmación en el mismo chat
    OB->>T: cita_agendada al grupo del tema o al asesor (correo de respaldo)
    opt el propietario exige aprobación
      OB->>PR: plantilla con botones aprobar / rechazar
      PR-->>API: respuesta → scheduled o cancelled
    end
    Note over API,C: appointment-reminders (cada 5 min): 1 h antes por defecto,<br/>en horario legal de contacto, máx. 2 por día y 3 por cita
  end
```

## e. Falla del proveedor de IA y aviso a soporte

```mermaid
sequenceDiagram
  autonumber
  participant W as Turno (api)
  participant IA as Servicio ai
  participant P1 as Proveedor principal
  participant P2 as Proveedor de respaldo
  participant DB as PostgreSQL
  participant J as ai-failure-alerts (cada minuto)
  actor S as Soporte y equipo
  W->>IA: /agent/run con la cadena de proveedores
  IA->>P1: llamada
  P1-->>IA: error (caído, sin saldo, límite)
  IA->>P2: mismo turno con el siguiente eslabón
  alt el respaldo responde
    P2-->>IA: respuesta
    IA-->>W: respuesta normal
  else todos fallan
    P2-->>IA: error
    IA-->>W: fallback = true
    W->>W: classifyAiFailure: nada se envía al cliente
    W->>DB: escalación (el chat queda visible en la Bandeja)
    W->>DB: ai_failure_incidents (dedup 15 min)
    J->>DB: incidentes pendientes
    J->>S: aviso por WhatsApp (persona o grupo) o correo
    Note over J,S: Al recuperarse, aviso de recuperación
  end
```
