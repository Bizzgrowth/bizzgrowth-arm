# Diagramas de estados

Estados reales de las entidades que mueven el negocio. Los valores salen de
`packages/contracts/src/enums.ts`; las transiciones permitidas, de `appointments/rules.ts` y
`contracts/role-rules.ts` (la API responde 409 `INVALID_STATE` fuera de ellas). La propuesta del
copiloto está en [flujo-copiloto](flujo-copiloto.md#3-estados-de-una-propuesta-copilot_actionsstatus).

## Lead

El equipo puede mover un lead entre estados libremente. El Empleado IA nunca pone `won` ni `lost`: deja
una sugerencia con evidencia (`lead_close_suggestions`: `pending` → `confirmed` | `dismissed`). Un puntaje
mayor a 40 promueve solo un lead `new` a `qualified`.

```mermaid
stateDiagram-v2
  [*] --> Contacto: el equipo escribió primero
  [*] --> new: la persona escribe · portal · alta manual · importación
  Contacto --> new: la persona responde (nace el lead)
  new --> qualified: puntaje mayor a 40 o el equipo
  qualified --> contacted
  contacted --> interested
  interested --> negotiating
  negotiating --> won: lo confirma una persona
  negotiating --> lost: lo confirma una persona
  interested --> lost
  won --> [*]
  lost --> [*]
  note right of negotiating
    La IA solo sugiere won o lost;
    una persona confirma o descarta
  end note
```

## Conversación: quién atiende

`conversations.status` es `active`, `escalated` o `closed`; aparte, `bot_paused` + `bot_paused_reason`
dicen si la IA responde. El spam además marca `leads.spam_at`.

```mermaid
stateDiagram-v2
  [*] --> IA_activa
  IA_activa --> Pausada_por_asesor: tomó el chat · respondió · pausa manual
  Pausada_por_asesor --> IA_activa: devolver a la IA (atiende lo pendiente)
  IA_activa --> Escalada: crear_escalacion o la red de seguridad
  Escalada --> IA_activa: escalación resuelta y sin otra abierta
  IA_activa --> Spam: spam evidente o marcar_spam
  Spam --> IA_activa: «No es spam» o vuelve con interés claro
  IA_activa --> Pausa_antiabuso: bot · repetido · sin sentido · ráfaga · tope
  Pausa_antiabuso --> IA_activa: 1.ª pausa por bot: 10 min
  Pausa_antiabuso --> Pausada_por_asesor: 2.ª pausa en 24 h espera a una persona
  IA_activa --> Cerrada: inactividad · eliminar chat · derechos de datos
  Escalada --> Cerrada
  Cerrada --> IA_activa: el cliente vuelve a escribir
```

| Estado del diagrama | En la base |
|---|---|
| IA activa | `status = active`, `bot_paused = false` |
| Pausada por asesor | `bot_paused_reason` = `taken`, `agent_reply`, `human_started`, `manual` |
| Escalada | `status = escalated`, `bot_paused_reason = escalation` |
| Spam | `bot_paused_reason = spam`, `leads.spam_at` |
| Pausa antiabuso | `bot_paused_reason` = `flood`, `repeated`, `gibberish`, `bot_detected`, `budget`, `manipulation`, `agent_pause` |
| Cerrada | `status = closed` |

## Cita

```mermaid
stateDiagram-v2
  [*] --> pending_approval: el propietario exige aprobación
  [*] --> scheduled
  [*] --> confirmed: confirmación automática
  pending_approval --> scheduled: propietario aprueba
  pending_approval --> cancelled: propietario rechaza
  scheduled --> confirmed: el cliente o el equipo confirma
  scheduled --> pending_approval: se reprograma y requiere aprobación
  scheduled --> escalated
  confirmed --> escalated
  pending_approval --> escalated
  escalated --> confirmed
  scheduled --> completed: realizada
  confirmed --> completed: realizada
  scheduled --> no_show
  confirmed --> no_show
  scheduled --> cancelled
  confirmed --> cancelled
  escalated --> cancelled
  completed --> [*]
  no_show --> [*]
  cancelled --> [*]
```

## Escalación

Solo el asignado o un administrador resuelve; solo un administrador reasigna una escalación en gestión.

```mermaid
stateDiagram-v2
  [*] --> open: la IA, la red de seguridad, el vigilante o una persona
  open --> in_progress: asignar
  in_progress --> in_progress: reasignar (solo admin)
  in_progress --> resolved: resolver
  resolved --> closed: cerrar
  resolved --> open: reabrir
  closed --> open: reabrir
  closed --> [*]
```
