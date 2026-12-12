# Proceso de negocio

> **En corto:** un cliente escribe, el Empleado IA lo atiende con datos reales, lo califica, lo asesora y
> agenda la visita; el equipo entra cuando hace falta una persona y lo controla todo desde el panel o
> el copiloto; el cierre lo decide siempre una persona. **Diagramas:** [procesos por carriles](../diagramas/procesos.md) ·
> [flujo del Empleado IA](../diagramas/flujo-empleado-ia.md) · [flujo del copiloto](../diagramas/flujo-copiloto.md) ·
> [secuencias](../diagramas/secuencias.md) · [estados](../diagramas/estados.md).

## Actores

Cliente final (comprador o arrendatario), Empleado IA, asesor (rol `agent`), administrador del negocio
(`admin`), solo lectura (`read_only`), propietario del inmueble, persona del equipo vinculada al
copiloto, proveedores de mensajería (Evolution por QR, Meta Cloud API, Instagram, Messenger) y el
superadministrador de la plataforma (consola `/plataforma`: aprueba inmobiliarias y modera). Stripe
está cableado pero sin uso: hoy no hay cobros.

## Reglas de negocio

- **Catálogo:** el Empleado IA y el portal solo muestran inmuebles `active` (y `reserved`, con cinta en
  el portal); nunca ofrece ni agenda `inactive`, `sold`, `rented`, ocultos o sin publicar.
- **Moderación posterior:** toda propiedad activa se publica al instante; los filtros (texto, precio, IA y
  clasificador de fotos) solo dejan alertas para la inmobiliaria y la plataforma. Única excepción
  automática: una foto o video para adultos con confianza alta se oculta y la propiedad no se publica
  hasta quitarla o reemplazarla.
- **Cuándo nace el lead:** cuando la persona escribe o responde (WhatsApp, Instagram, Messenger,
  formulario del portal) o el equipo lo registra o importa. Si el equipo escribe primero, solo existe
  un contacto (`leads.lead_since` nulo) que no cuenta como lead hasta que responda. Teléfono único por negocio.
- **Calificación:** un puntaje mayor a 40 promueve solo a un lead `new` a `qualified`
  (`leads/score.ts`). Los «Me interesa» del portal entran sin verificar hasta una señal real
  (WhatsApp, cita confirmada o un asesor).
- **Cierre:** el Empleado IA nunca pone `won` ni `lost`; deja una sugerencia con evidencia que una
  persona confirma o descarta (`lead_close_suggestions`).
- **Agenda:** la disponibilidad real es propietario ∩ asesor − citas − bloqueos − festivos; la base
  impide dos citas a la misma hora por asesor o por inmueble (restricción `EXCLUDE`). Si el propietario
  exige aprobación, la cita nace `pending_approval`.
- **Avisos al cliente:** recordatorio 1 h antes por defecto, en el horario legal de contacto (Ley 2300),
  máx. 2 mensajes por día y 3 por cita ([RECORDATORIOS-MATRIZ](../arquitectura/RECORDATORIOS-MATRIZ.md)).
- **Spam:** el Empleado IA deja de atender el spam sin escalarlo; quien muestra interés real nunca se marca
  y «No es spam» lo reactiva.
- **Fallas de la IA:** si ningún proveedor responde, al cliente no se le envía nada; se escala y se avisa
  a soporte. Un mensaje de cliente nunca se queda sin respuesta: el vigilante reintenta una vez y si no, escala.
- **Datos personales (Ley 1581):** aviso de privacidad antes de la primera respuesta, casilla obligatoria
  en los formularios públicos y evidencia en `consent_records`.
- **Copiloto:** ningún cambio se aplica sin el «sí» de quien lo pidió; cada persona actúa con los
  permisos de su rol y todo queda auditado con el canal `whatsapp_copilot`.
- **Planes y cobros:** el código de límites existe pero está apagado (`PLAN_LIMITS_ENABLED=false`); no hay cobros.

## Fuera de alcance

Consignación de propiedades y contratos de arriendo (comisión, mora, IPC).
