import type {
  API_KEY_SCOPES,
  APPOINTMENT_STATUSES,
  AUDIT_ACTOR_TYPES,
  AUTOMATION_TYPES,
  CONTACT_PREFERENCES,
  CONVERSATION_STATUSES,
  DASHBOARD_CHAT_ROLES,
  DOCUMENT_STATUSES,
  ESCALATION_CATEGORIES,
  ESCALATION_HISTORY_ACTIONS,
  ESCALATION_ORIGINS,
  ESCALATION_PRIORITIES,
  ESCALATION_REASON_CODES,
  ESCALATION_STATUSES,
  INTEGRATION_KINDS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LEAD_URGENCIES,
  MESSAGE_ROLES,
  MONITOR_STEP_STATUSES,
  MONITOR_STEPS,
  MONITOR_TEST_RUN_STATUSES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_RECIPIENT_TYPES,
  NOTIFICATION_RELATED_TYPES,
  NOTIFICATION_STATUSES,
  OPERATION_TYPES,
  PENDING_FAILURE_TYPES,
  PENDING_ROLES,
  PENDING_STATUSES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  SUBSCRIPTION_STATUSES,
  TENANT_PLANS,
  USER_ROLES,
  WHATSAPP_CHANNEL_STATUSES,
  WHATSAPP_PROVIDERS,
} from '@inmobiliaria/contracts'

/*
 * Etiquetas en español de TODOS los códigos de enum que llegan de la API. Fuente única para la
 * UI: ningún componente debe mostrar un código crudo ("rent", "in_progress"…).
 *
 * Regla de bundle: este módulo solo importa TIPOS de '@inmobiliaria/contracts' (la entrada raíz
 * arrastra Zod, que no debe entrar en el bundle inicial). Los mapas son literales y TypeScript
 * exige que cubran cada valor del enum.
 */

type Values<T extends readonly string[]> = T[number]

// --- Usuarios y cuenta ---

export const ROLE_LABELS: Record<Values<typeof USER_ROLES>, string> = {
  admin: 'Administrador',
  agent: 'Agente',
  read_only: 'Solo lectura',
}

export const PLAN_LABELS: Record<Values<typeof TENANT_PLANS>, string> = {
  esencial: 'Esencial',
  premium: 'Premium',
}

export const SUBSCRIPTION_STATUS_LABELS: Record<Values<typeof SUBSCRIPTION_STATUSES>, string> = {
  trialing: 'En prueba',
  active: 'Activa',
  past_due: 'Pago vencido',
  canceled: 'Cancelada',
  incomplete: 'Pago incompleto',
  incomplete_expired: 'Pago expirado',
  unpaid: 'Sin pagar',
  paused: 'Pausada',
}

// --- Inmuebles ---

export const PROPERTY_TYPE_LABELS: Record<Values<typeof PROPERTY_TYPES>, string> = {
  house: 'Casa',
  apartment: 'Apartamento',
  land: 'Lote',
  commercial: 'Local comercial',
  office: 'Oficina',
  warehouse: 'Bodega',
}

/** Operación de un inmueble (lo que ofrece la inmobiliaria). */
export const OPERATION_LABELS: Record<Values<typeof OPERATION_TYPES>, string> = {
  sale: 'Venta',
  rent: 'Arriendo',
}

/** Operación que busca un lead (lo que quiere el cliente). */
export const LEAD_OPERATION_LABELS: Record<Values<typeof OPERATION_TYPES>, string> = {
  sale: 'Compra',
  rent: 'Arriendo',
}

export const PROPERTY_STATUS_LABELS: Record<Values<typeof PROPERTY_STATUSES>, string> = {
  active: 'Activa',
  reserved: 'Reservada',
  inactive: 'Inactiva',
  sold: 'Vendida',
  rented: 'Arrendada',
}

/** Amenidades conocidas (mismo texto que `AMENITY_LABELS` de contracts). Se aceptan claves libres. */
export const AMENITY_LABELS: Readonly<Record<string, string>> = {
  pool: 'Piscina',
  garden: 'Jardín',
  gym: 'Gimnasio',
  security: 'Seguridad 24/7',
  rooftop: 'Terraza',
  parking: 'Parqueadero',
  storage: 'Depósito',
  pets_allowed: 'Acepta mascotas',
  furnished: 'Amoblado',
  meeting_rooms: 'Salón comunal',
  elevator: 'Ascensor',
  balcony: 'Balcón',
  bbq: 'Zona BBQ',
  playground: 'Parque infantil',
}

export const CONTACT_PREFERENCE_LABELS: Record<Values<typeof CONTACT_PREFERENCES>, string> = {
  whatsapp: 'WhatsApp',
  call: 'Llamada',
  email: 'Correo',
}

// --- Leads y conversaciones ---

export const LEAD_STATUS_LABELS: Record<Values<typeof LEAD_STATUSES>, string> = {
  new: 'Nuevo',
  qualified: 'Calificado',
  contacted: 'Contactado',
  interested: 'Interesado',
  negotiating: 'Negociando',
  won: 'Ganado',
  lost: 'Perdido',
}

export const LEAD_SOURCE_LABELS: Record<Values<typeof LEAD_SOURCES>, string> = {
  whatsapp: 'WhatsApp',
  web: 'Web',
  manual: 'Manual',
  referral: 'Referido',
  instagram: 'Instagram',
  messenger: 'Messenger',
  advisor: 'Iniciado por asesor',
}

export const LEAD_URGENCY_LABELS: Record<Values<typeof LEAD_URGENCIES>, string> = {
  low: 'Baja',
  medium: 'Media',
  high: 'Alta',
}

export const CONVERSATION_STATUS_LABELS: Record<Values<typeof CONVERSATION_STATUSES>, string> = {
  active: 'Activa',
  escalated: 'Escalada',
  closed: 'Cerrada',
}

export const MESSAGE_ROLE_LABELS: Record<Values<typeof MESSAGE_ROLES>, string> = {
  user: 'Cliente',
  assistant: 'Empleado IA',
  system: 'Sistema',
}

export const DASHBOARD_CHAT_ROLE_LABELS: Record<Values<typeof DASHBOARD_CHAT_ROLES>, string> = {
  user: 'Tú',
  assistant: 'Asistente IA',
}

// --- Citas ---

export const APPOINTMENT_STATUS_LABELS: Record<Values<typeof APPOINTMENT_STATUSES>, string> = {
  scheduled: 'Agendada',
  confirmed: 'Confirmada',
  completed: 'Realizada',
  cancelled: 'Cancelada',
  no_show: 'No asistió',
  pending_approval: 'Pendiente de aprobación',
  escalated: 'Escalada',
}

// --- Escalaciones ---

export const ESCALATION_PRIORITY_LABELS: Record<Values<typeof ESCALATION_PRIORITIES>, string> = {
  normal: 'Normal',
  high: 'Alta',
  critical: 'Crítica',
}

export const ESCALATION_STATUS_LABELS: Record<Values<typeof ESCALATION_STATUSES>, string> = {
  open: 'Abierta',
  in_progress: 'En gestión',
  resolved: 'Resuelta',
  closed: 'Cerrada',
}

export const ESCALATION_ORIGIN_LABELS: Record<Values<typeof ESCALATION_ORIGINS>, string> = {
  manual: 'Manual',
  automatic: 'Automática',
}

export const ESCALATION_CATEGORY_LABELS: Record<Values<typeof ESCALATION_CATEGORIES>, string> = {
  plomeria: 'Plomería',
  electricidad: 'Electricidad',
  estructura: 'Estructura',
  cerrajeria: 'Cerrajería',
  fumigacion: 'Fumigación',
  electrodomesticos: 'Electrodomésticos',
  otro: 'Otro',
}

/** Motivos estables que envía el agente IA al escalar. */
export const ESCALATION_REASON_LABELS: Record<Values<typeof ESCALATION_REASON_CODES>, string> = {
  user_request: 'Solicitud del cliente',
  complex_question: 'Pregunta compleja',
  complaint: 'Queja',
  negotiation: 'Negociación de precio',
  timeout: 'Sin respuesta a tiempo',
  frustration: 'Cliente frustrado',
  closing: 'Fase de cierre',
  unanswered: 'Preguntas sin responder',
  other: 'Otro motivo',
  data_rights: 'Derechos del titular (Ley 1581)',
  assistant_paused: 'Empleado IA en pausa (posible bot ajeno o abuso)',
}

/** Códigos heredados (v1, seed, comandos) que no están en `ESCALATION_REASON_CODES`. */
export const LEGACY_ESCALATION_REASON_LABELS: Readonly<Record<string, string>> = {
  cliente_solicita_humano: 'El cliente pidió hablar con una persona',
  solicitud_humano: 'El cliente pidió hablar con una persona',
  mantenimiento: 'Mantenimiento',
  queja: 'Queja',
  viaje: 'Viaje',
  manual: 'Escalación manual',
  owner_unavailable: 'Propietario no disponible',
  escalation_active: 'Escalación activa',
  bot_paused_escalation_active: 'Empleado IA en pausa por escalación activa',
  contact_excluded: 'Contacto excluido',
  agent_reply: 'Respuesta de un asesor',
}

export const ESCALATION_HISTORY_ACTION_LABELS: Record<
  Values<typeof ESCALATION_HISTORY_ACTIONS>,
  string
> = {
  created: 'Escalación creada',
  updated: 'Datos actualizados',
  assigned: 'Asignada',
  resolved: 'Resuelta',
  closed: 'Cerrada',
  reopened: 'Reabierta',
  note: 'Nota',
  priority_raised: 'Prioridad elevada',
  deduplicated: 'Mensaje repetido del cliente',
  attachment_added: 'Adjunto agregado',
  attachment_removed: 'Adjunto eliminado',
}

// --- Configuración: documentos, automatizaciones, canales, integraciones ---

export const DOCUMENT_STATUS_LABELS: Record<Values<typeof DOCUMENT_STATUSES>, string> = {
  pending: 'En cola',
  processing: 'Procesando',
  ready: 'Listo',
  error: 'Error',
}

export const AUTOMATION_TYPE_LABELS: Record<Values<typeof AUTOMATION_TYPES>, string> = {
  reminders: 'Recordatorios de citas',
  retry_queue: 'Reintento de mensajes',
  auto_despause: 'Reactivar el Empleado IA',
  unanswered_escalation: 'Escalaciones sin respuesta',
  expire_approvals: 'Vencimiento de aprobaciones',
  followup: 'Seguimiento de leads',
  cold_followup: 'Seguimiento de clientes fríos',
  visit_survey: 'Encuesta después de la visita',
}

export const WHATSAPP_PROVIDER_LABELS: Record<Values<typeof WHATSAPP_PROVIDERS>, string> = {
  evolution: 'WhatsApp (código QR · Evolution API)',
  meta: 'WhatsApp Business Cloud API (Meta)',
  twilio: 'Twilio WhatsApp',
}

export const WHATSAPP_CHANNEL_STATUS_LABELS: Record<
  Values<typeof WHATSAPP_CHANNEL_STATUSES>,
  string
> = {
  disconnected: 'Desconectado',
  connecting: 'Conectando',
  connected: 'Conectado',
  error: 'Error',
}

export const INTEGRATION_LABELS: Record<Values<typeof INTEGRATION_KINDS>, string> = {
  wasi: 'Wasi (CRM inmobiliario)',
  notion: 'Notion',
  stripe: 'Stripe',
  email: 'Correo (SMTP)',
  twilio: 'Twilio',
  meta_app: 'App de Meta',
  elevenlabs: 'ElevenLabs (voz del Empleado IA)',
}

export const API_KEY_SCOPE_LABELS: Record<Values<typeof API_KEY_SCOPES>, string> = {
  read: 'Lectura',
  write: 'Escritura',
  '*': 'Acceso total',
}

export const AUDIT_ACTOR_LABELS: Record<Values<typeof AUDIT_ACTOR_TYPES>, string> = {
  user: 'Usuario',
  system: 'Sistema',
  api_key: 'Clave API',
  platform: 'Plataforma',
}

// --- Notificaciones y cola de reintentos ---

export const NOTIFICATION_CHANNEL_LABELS: Record<Values<typeof NOTIFICATION_CHANNELS>, string> = {
  meta_whatsapp: 'WhatsApp (Meta)',
  evolution_whatsapp: 'WhatsApp (código QR)',
  twilio_whatsapp: 'WhatsApp (Twilio)',
  email: 'Correo',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

export const NOTIFICATION_RECIPIENT_LABELS: Record<
  Values<typeof NOTIFICATION_RECIPIENT_TYPES>,
  string
> = {
  client: 'Cliente',
  agent: 'Agente',
  admin: 'Administrador',
}

export const NOTIFICATION_RELATED_LABELS: Record<
  Values<typeof NOTIFICATION_RELATED_TYPES>,
  string
> = {
  appointment: 'Cita',
  escalation: 'Escalación',
  reminder: 'Recordatorio',
  availability_inquiry: 'Consulta de disponibilidad',
  property: 'Propiedad',
}

export const NOTIFICATION_STATUS_LABELS: Record<Values<typeof NOTIFICATION_STATUSES>, string> = {
  pending: 'Pendiente',
  sent: 'Enviada',
  failed: 'Fallida',
}

export const PENDING_FAILURE_LABELS: Record<Values<typeof PENDING_FAILURE_TYPES>, string> = {
  log_conversation: 'Registro de la conversación',
  send_whatsapp: 'Envío por WhatsApp',
  both: 'Registro y envío',
}

export const PENDING_ROLE_LABELS: Record<Values<typeof PENDING_ROLES>, string> = {
  user: 'Cliente',
  assistant: 'Empleado IA',
}

export const PENDING_STATUS_LABELS: Record<Values<typeof PENDING_STATUSES>, string> = {
  pending: 'Pendiente',
  retrying: 'Reintentando',
  resolved: 'Resuelto',
  dead: 'Descartado',
}

// --- Monitor ---

export const MONITOR_STEP_LABELS: Record<Values<typeof MONITOR_STEPS>, string> = {
  received: 'Mensaje recibido',
  dedup_check: 'Deduplicación',
  tenant_lookup: 'Identificar inmobiliaria',
  spam_check: 'Filtro de spam/excluidos',
  lead_context: 'Contexto del lead',
  log_user_msg: 'Registro del mensaje',
  agent_done: 'Respuesta del agente IA',
  send_whatsapp: 'Envío por WhatsApp',
  send_media: 'Envío de multimedia',
  error: 'Error',
}

/** Pasos que la API registra fuera de `MONITOR_STEPS` (comandos y respuestas de propietarios). */
const MONITOR_EXTRA_STEP_LABELS: Readonly<Record<string, string>> = {
  bot_command: 'Comando del equipo por WhatsApp',
  owner_reply: 'Respuesta del propietario',
  resume_turn: 'Turno al devolver el control al Empleado IA',
  no_reply: 'El Empleado IA decidió no responder',
  media_understanding: 'Audio, imagen o documento del cliente',
  voice_summary: 'Resumen de una nota de voz larga',
  prompt_injection: 'Intento de manipular al Empleado IA',
  output_filter: 'Filtro de salida',
  ai_failure: 'Falla de la IA',
}

export function monitorStepLabel(step: string | null | undefined): string {
  if (step && Object.hasOwn(MONITOR_EXTRA_STEP_LABELS, step)) {
    return MONITOR_EXTRA_STEP_LABELS[step] ?? step
  }
  return label(MONITOR_STEP_LABELS, step)
}

export const MONITOR_STEP_STATUS_LABELS: Record<Values<typeof MONITOR_STEP_STATUSES>, string> = {
  ok: 'Correcto',
  error: 'Error',
  skipped: 'Omitido',
  blocked: 'Bloqueado',
}

export const MONITOR_TEST_RUN_STATUS_LABELS: Record<
  Values<typeof MONITOR_TEST_RUN_STATUSES>,
  string
> = {
  running: 'En curso',
  passed: 'Superada',
  failed: 'Con fallos',
  error: 'Error',
}

// --- Helpers ---

/**
 * Último recurso para un código desconocido: "cliente_solicita_humano" → "Cliente solicita
 * humano". Separa snake_case/kebab-case, colapsa espacios y pone mayúscula inicial.
 */
export function humanizeCode(code: string | null | undefined): string {
  if (code === null || code === undefined) return ''
  const words = String(code).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
  if (!words) return ''
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Etiqueta de `value` en `map`; si la API envía un valor fuera del enum, lo humaniza en vez
 * de mostrar el código crudo. Vacío/nulo → ''.
 */
export function label<K extends string>(
  map: Readonly<Record<K, string>>,
  value: string | null | undefined,
): string {
  if (value === null || value === undefined || value === '') return ''
  if (Object.hasOwn(map, value)) return map[value as K]
  return humanizeCode(value)
}

/** Parece un código (snake_case en minúsculas) y no texto escrito por una persona. */
const CODE_RE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/

/**
 * Busca el código (sin distinguir mayúsculas) en los mapas; si no está, humaniza los códigos
 * y deja el texto libre tal cual.
 */
export function codeOrText(
  maps: readonly Readonly<Record<string, string>>[],
  value: string | null | undefined,
  empty: string,
): string {
  const v = value?.trim()
  if (!v) return empty
  const key = v.toLowerCase()
  for (const map of maps) if (Object.hasOwn(map, key)) return map[key] ?? v
  return CODE_RE.test(v) ? humanizeCode(v) : v
}

/**
 * Motivo de una escalación para la UI. Códigos conocidos y heredados → texto en español;
 * otros códigos (snake_case) → humanizados; texto libre de las escalaciones manuales → tal cual.
 */
export function escalationReasonLabel(reason: string | null | undefined): string {
  return codeOrText(
    [ESCALATION_REASON_LABELS, LEGACY_ESCALATION_REASON_LABELS],
    reason,
    'Sin motivo',
  )
}

/** Amenidad: clave conocida → etiqueta; clave libre en snake_case → humanizada; texto → tal cual. */
export function amenityLabel(key: string | null | undefined): string {
  const label = codeOrText([AMENITY_LABELS], key, '')
  // Texto libre escrito en minúscula ("aire acondicionado"): en una lista se lee con mayúscula.
  return label.charAt(0).toLocaleUpperCase('es-CO') + label.slice(1)
}
