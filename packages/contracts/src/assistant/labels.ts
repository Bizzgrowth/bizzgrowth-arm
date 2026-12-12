import type { AssistantConfig } from './config'
import type { AssistantNodes } from './node-schemas'
import { ASSISTANT_NODE_IDS, type AssistantNodeId } from './nodes'

/*
 * Etiquetas en español de cada campo (formularios del panel y diferencias entre versiones:
 * "Duración de la visita: 60 → 45"). Tipadas contra los esquemas: un campo nuevo sin etiqueta
 * no compila.
 */
export const ASSISTANT_FIELD_LABELS: {
  [N in keyof AssistantNodes]: Record<keyof AssistantNodes[N], string>
} = {
  welcome: {
    enabled: 'Activo',
    assistant_name: 'Nombre del Empleado IA',
    greeting_guide: 'Guía del saludo',
    mention_catalog: 'Mencionar el catálogo en línea',
  },
  hours: {
    enabled: 'Activo',
    after_hours_mode: 'Fuera del horario',
    after_hours_guide: 'Guía fuera del horario',
    holidays_closed: 'Festivos cerrado',
  },
  qualification: {
    enabled: 'Activo',
    questions: 'Preguntas',
    custom_questions: 'Preguntas propias',
    strategy: 'Estrategia',
    max_questions_per_message: 'Preguntas por mensaje',
  },
  search: {
    enabled: 'Activo',
    max_properties: 'Propiedades por respuesta',
    list_max: 'Inmuebles en el listado',
    auto_album: 'Enviar álbum de fotos',
    media_per_property: 'Fotos por propiedad',
    media_per_turn: 'Archivos por respuesta',
    assistant_media_max: 'Fotos elegibles por propiedad',
    card_fields: 'Datos de la ficha',
    catalog_link: 'Enlace "ver todas"',
    no_results: 'Sin resultados',
  },
  scheduling: {
    enabled: 'Activo',
    duration_minutes: 'Duración de la visita (min)',
    buffer_minutes: 'Margen entre visitas (min)',
    min_notice_hours: 'Anticipación mínima (h)',
    horizon_days: 'Horizonte de agenda (días)',
    slots_to_offer: 'Horarios a ofrecer',
    required_data: 'Datos para agendar',
    allow_reschedule: 'Permitir reprogramar',
    max_reschedules: 'Reprogramaciones máximas',
    allow_cancel: 'Permitir cancelar',
    offer_rebook_on_cancel: 'Ofrecer reagendar al cancelar',
    late_cancel_hours: 'Cancelación tardía (h antes)',
    auto_confirm: 'Confirmar automáticamente',
    companions_before_booking: 'Exigir datos de acompañantes para agendar',
  },
  reminders: {
    enabled: 'Activo',
    first_reminder: 'Primer recordatorio (confirmación)',
    first_reminder_hours: 'Primer recordatorio: horas antes',
    ask_confirmation: 'Pedir confirmación SÍ/NO',
    final_reminder: 'Recordatorio final',
    final_reminder_hours: 'Recordatorio final: horas antes',
    min_gap_hours: 'Margen después de agendar (h)',
    final_min_gap_minutes: 'Recordatorio final: margen después de agendar (min)',
    decline_cancels: 'Cancelar la visita si responde NO',
    offer_reschedule: 'Opciones «Sí, voy» / «Reprogramar»',
    unconfirmed_alert: 'Avisar al equipo si no confirma',
    unconfirmed_alert_minutes: 'Avisar si no responde tras (min)',
    no_show_minutes: 'Preguntar resultado tras (min)',
    no_show_alert_after: 'Alerta tras inasistencias',
    late_cancel_notify: 'Aviso de cancelación tardía',
  },
  escalation: {
    enabled: 'Activo',
    reasons: 'Motivos de escalación',
    client_message_guide: 'Guía del mensaje al cliente',
    pause_bot: 'Pausar el Empleado IA al escalar',
    keep_active_on_info: 'Seguir atendiendo en escalaciones informativas',
  },
  knowledge: {
    enabled: 'Activo',
    precision: 'Precisión',
    top_k: 'Fragmentos por respuesta',
    max_context_chars: 'Texto máximo de contexto',
    use_when: 'Cuándo usarlo',
    chunk_chars: 'Tamaño del fragmento',
    chunk_overlap: 'Solape entre fragmentos',
  },
  memory: { enabled: 'Activo', depth: 'Profundidad' },
  rules: {
    enabled: 'Activo',
    never_say: 'Nunca decir',
    out_of_scope: 'Fuera de alcance',
    extra_instructions: 'Instrucciones adicionales',
    abuse_protection: 'Protección antiabuso',
    abuse_flood_messages: 'Ráfaga: mensajes en 2 minutos',
    abuse_repeated_messages: 'Mensajes repetidos en 15 minutos',
    abuse_cooldown_minutes: 'Pausa antes de reanudarse (min)',
    abuse_manipulation_attempts: 'Intentos de manipulación antes de pausar',
    ai_turns_per_hour: 'Respuestas de IA por conversación en 1 hora',
    ai_turns_per_day: 'Respuestas de IA por conversación en 24 horas',
    ai_turns_tenant_day: 'Respuestas de IA de toda la inmobiliaria en 24 horas',
    spam_protection: 'Detectar spam y dejar de atenderlo',
    spam_sensitivity: 'Sensibilidad del detector de spam',
    reply_wait_min_seconds: 'Silencio antes de responder (s)',
    reply_wait_max_seconds: 'Espera si el cliente sigue escribiendo (s)',
    reply_wait_cap_seconds: 'Tope de espera con mensajes seguidos (s)',
    no_reply_max_streak: 'Turnos seguidos sin responder antes de avisar al equipo',
  },
  style: {
    enabled: 'Activo',
    address_as: 'Trato',
    emojis: 'Emojis',
    regional: 'Regionalismo',
    length: 'Largo de las respuestas',
    creativity: 'Creatividad',
    examples: 'Ejemplos de tono',
  },
}

/** Diferencia campo a campo (`before` → `after`) entre dos configuraciones, en orden del lienzo. */
export function assistantDiff(
  before: AssistantConfig,
  after: AssistantConfig,
): {
  node: AssistantNodeId
  field: string
  path: string
  label: string
  before: unknown
  after: unknown
}[] {
  const out = []
  for (const node of ASSISTANT_NODE_IDS) {
    const a = before.nodes[node] as Record<string, unknown>
    const b = after.nodes[node] as Record<string, unknown>
    const labels = ASSISTANT_FIELD_LABELS[node] as Record<string, string>
    for (const field of Object.keys(labels)) {
      if (JSON.stringify(a[field]) === JSON.stringify(b[field])) continue
      out.push({
        node,
        field,
        path: `nodes.${node}.${field}`,
        label: labels[field] ?? field,
        before: a[field],
        after: b[field],
      })
    }
  }
  return out
}

/**
 * Rutas (`nodes.scheduling.duration_minutes`) que difieren: para la auditoría (sin el contenido)
 * y para "N cambios sin publicar".
 */
export function assistantChangedPaths(a: AssistantConfig, b: AssistantConfig): string[] {
  return assistantDiff(a, b).map((d) => d.path)
}

/** Nodos con algún cambio entre dos configuraciones (en el orden del lienzo). */
export function assistantChangedNodes(a: AssistantConfig, b: AssistantConfig): AssistantNodeId[] {
  const nodes = new Set(assistantDiff(a, b).map((d) => d.node))
  return ASSISTANT_NODE_IDS.filter((id) => nodes.has(id))
}
