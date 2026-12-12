# Proceso de negocio por carriles

El ciclo comercial de un negocio con Bizzgrowth ARM: captar → calificar → asesorar → agendar → acompañar →
cerrar → aprender. Cada carril muestra quién hace qué. El Empleado IA lleva el día a día, el equipo
entra cuando hace falta una persona (y lo controla todo desde el panel o el copiloto), y la plataforma
garantiza datos reales, agenda sin choques, avisos y auditoría. El cierre (`won`/`lost`) siempre lo
decide una persona.

Cada etapa es una franja y el color de cada caja es su carril: azul = cliente, naranja = Empleado IA,
verde = equipo y copiloto, morado = plataforma.

```mermaid
flowchart TB
  classDef cli fill:#e8f1ff,stroke:#3b6fd8,color:#0b1d40
  classDef ia fill:#fff1e6,stroke:#e46a00,color:#3d1a00
  classDef eq fill:#e9f8ee,stroke:#1f8a4c,color:#0b2e19
  classDef pl fill:#f2ecff,stroke:#6b46c1,color:#22104d

  subgraph S1["1 · Captar"]
    c1["Escribe por WhatsApp, Instagram,<br/>Messenger o desde el portal"]:::cli
    i1["Responde 24/7 una sola vez<br/>filtra spam y bots · aviso de privacidad"]:::ia
    p1["Nace el lead cuando la persona escribe<br/>aislado por negocio con RLS"]:::pl
  end
  subgraph S2["2 · Calificar"]
    c2["Cuenta qué busca:<br/>texto, audio o foto"]:::cli
    i2["Presupuesto, zona, tipo, urgencia<br/>actualizar_lead · memoria del cliente"]:::ia
  end
  subgraph S3["3 · Asesorar"]
    i3["Datos reales: buscar_propiedades,<br/>ver_propiedad, enviar_media, conocimiento"]:::ia
    c3["Ve fichas, fotos y videos"]:::cli
    i6["Caso complejo: crear_escalacion"]:::ia
    e1["Recibe el aviso y toma el chat<br/>en la Bandeja o el celular"]:::eq
  end
  subgraph S4["4 · Agendar"]
    c4["Elige día y hora"]:::cli
    i4["consultar_disponibilidad<br/>solicitar_cita"]:::ia
    p2["Agenda sin choques:<br/>asesor ∩ inmueble ∩ propietario"]:::pl
    e2["Aviso de cita nueva al grupo<br/>o al asesor · propietario aprueba"]:::eq
  end
  subgraph S5["5 · Acompañar"]
    p3["Recordatorios en horario legal<br/>1 h antes por defecto"]:::pl
    c5["Confirma, reprograma o cancela"]:::cli
    i5["confirmar_asistencia<br/>reprogramar_cita · cancelar_cita"]:::ia
    e3["Consulta y ajusta por el copiloto<br/>con confirmación SÍ"]:::eq
  end
  subgraph S6["6 · Cerrar"]
    e4["Hace la visita:<br/>realizada o no asistió"]:::eq
    i7["Sugiere ganado o perdido<br/>con evidencia"]:::ia
    e5["Una persona confirma<br/>o descarta el cierre"]:::eq
  end
  subgraph S7["7 · Aprender"]
    p4["Métricas, embudo<br/>y auditoría inmutable"]:::pl
    p5["Trazas de cada turno<br/>y banco de escenarios (evals)"]:::pl
    e6["Ajusta y publica las reglas<br/>del Empleado IA"]:::eq
  end

  c1 --> i1 --> p1 --> c2 --> i2 --> i3 --> c3 --> c4 --> i4 --> p2 --> e2
  i3 -.-> i6 --> e1
  p2 --> p3 --> c5 --> i5 --> e3
  e3 --> e4 --> e5
  i7 --> e5
  e5 --> p4 --> p5 --> e6
  e6 -. mejora .-> i1
```

| Etapa | Estado típico del lead (el equipo puede moverlo libremente) | Dónde se ve |
|---|---|---|
| Captar | `new` (o contacto sin lead si el equipo escribió primero) | Bandeja, Leads |
| Calificar | `qualified` | Ficha del lead, embudo |
| Asesorar | `contacted` · `interested` | Bandeja con la traza de la IA |
| Agendar / acompañar | `interested` · `negotiating` | Agenda, Citas |
| Cerrar | `won` · `lost` (lo confirma una persona) | Leads, Dashboard |
| Aprender | — | Monitor, [QA](../proceso/QA-EMPLEADO-IA.md) |

Estados completos en [estados](estados.md). Reglas de negocio vigentes en [PROCESO](../proceso/PROCESO.md).
