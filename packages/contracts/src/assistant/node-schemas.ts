import { z } from 'zod'
import { SPAM_DEFAULTS, SPAM_SENSITIVITIES } from '../spam'
import { DEFAULT_STYLE_EXAMPLES } from './defaults'

/*
 * Un esquema por nodo (ASISTENTE-CONFIGURABLE.md §5.2): tipos, límites y valores por defecto.
 * Claves snake_case (documento jsonb, como `settings`). Todo campo tiene `.default()` con sus
 * validaciones ANTES del default (así `patchSchemaOf` arma el parche de cada nodo sin defaults:
 * un PATCH no pisa lo que no envía). Los nodos obligatorios llevan `enabled: true` fijo.
 * Las reglas entre nodos van en `config.ts` (`assistantConfigSchema`).
 */

const text = (max: number) => z.string().trim().max(max, `Máximo ${max} caracteres`)
const int = (min: number, max: number) =>
  z.number().int('Debe ser un número entero').min(min, `Mínimo ${min}`).max(max, `Máximo ${max}`)
const required = z.literal(true, 'Este nodo es obligatorio: no se puede apagar').default(true)
const optional = z.boolean().default(true)

/** Lista sin repetidos (por la clave que devuelve `key`). */
const uniqueCheck =
  <T>(key: (v: T) => unknown) =>
  (list: T[], ctx: z.RefinementCtx) => {
    if (new Set(list.map(key)).size !== list.length) {
      ctx.addIssue({ code: 'custom', message: 'Hay valores repetidos' })
    }
  }

// --- N1 Bienvenida -----------------------------------------------------------------------------
export const welcomeNodeSchema = z.object({
  enabled: required,
  /** Nombre con que se presenta; nulo = "asistente virtual de {inmobiliaria}". */
  assistant_name: z
    .string()
    .trim()
    .min(2, 'Mínimo 2 caracteres')
    .max(40, 'Máximo 40 caracteres')
    .nullable()
    .default(null),
  /** Guía (no texto fijo) del primer contacto. */
  greeting_guide: text(600).default(''),
  /** Menciona el catálogo en línea al presentarse. */
  mention_catalog: z.boolean().default(false),
})

// --- N2 Horario --------------------------------------------------------------------------------
export const AFTER_HOURS_MODES = ['answer_and_promise', 'answer_and_escalate_now'] as const
export const hoursNodeSchema = z.object({
  enabled: required,
  after_hours_mode: z.enum(AFTER_HOURS_MODES).default('answer_and_promise'),
  after_hours_guide: text(300).default(''),
  /** Festivos de Colombia = cerrado (el horario del equipo vive en Configuración › General). */
  holidays_closed: z.boolean().default(true),
})

// --- N3 Calificación ---------------------------------------------------------------------------
export const QUALIFICATION_FIELDS = [
  'operation',
  'location',
  'budget',
  'property_type',
  'bedrooms',
  'move_in_date',
  'payment_method',
  'pets',
  'parking',
] as const
export type QualificationField = (typeof QUALIFICATION_FIELDS)[number]
export const QUALIFICATION_STRATEGIES = ['show_first', 'qualify_first'] as const

const qualificationQuestionSchema = z.object({
  field: z.enum(QUALIFICATION_FIELDS),
  required: z.boolean().default(false),
})
export const qualificationNodeSchema = z.object({
  enabled: optional,
  questions: z
    .array(qualificationQuestionSchema)
    .max(8, 'Máximo 8 preguntas')
    .superRefine(uniqueCheck((q) => q.field))
    .default([
      { field: 'operation', required: true },
      { field: 'location', required: false },
      { field: 'budget', required: false },
    ]),
  custom_questions: z
    .array(text(120).min(3, 'Mínimo 3 caracteres'))
    .max(3, 'Máximo 3 preguntas propias')
    .default([]),
  strategy: z.enum(QUALIFICATION_STRATEGIES).default('show_first'),
  max_questions_per_message: int(1, 2).default(1),
})

// --- N4 Búsqueda -------------------------------------------------------------------------------
export const CARD_FIELDS = ['price', 'admin_fee', 'area', 'rooms', 'reference', 'link'] as const
/** La «Ref.» es un código interno; se puede activar en el panel, no va por defecto. */
export const DEFAULT_CARD_FIELDS = CARD_FIELDS.filter((f) => f !== 'reference')
export const NO_RESULTS_MODES = ['register_and_notify', 'escalate'] as const
export const searchNodeSchema = z.object({
  enabled: required,
  /** Fichas completas por respuesta (cuando el cliente pide detalles de varias). */
  max_properties: int(1, 5).default(3),
  /**
   * inmuebles del LISTADO (un solo mensaje, lista numerada compacta, destacados primero,
   * enlace al catálogo y "y N más"). Con 1 000+ inmuebles la búsqueda trae solo estos N y el total.
   */
  list_max: int(1, 15).default(10),
  /**
   * Fotos automáticas al presentar un inmueble. apagado por defecto (antes enviaba el
   * álbum entero de CADA inmueble mostrado: 30 fotos en un turno). Las fotos salen cuando el
   * cliente pide UNA propiedad o pide fotos.
   */
  auto_album: z.boolean().default(false),
  /** fotos como máximo de una propiedad en un turno. */
  media_per_property: int(0, 10).default(3),
  /** archivos (fotos y videos) como máximo en un turno, de todas las propiedades. */
  media_per_turn: int(0, 10).default(5),
  /**
   * cuántas fotos y videos puede ELEGIR quien publica para que el asistente envíe de cada
   * propiedad (casilla «Enviar por WhatsApp» del formulario y la ficha). Es un tope de la
   * inmobiliaria, no del código: el máximo técnico es lo que admite una propiedad (50 + 20).
   */
  assistant_media_max: int(1, 70).default(10),
  card_fields: z
    .array(z.enum(CARD_FIELDS))
    .max(CARD_FIELDS.length)
    .superRefine(uniqueCheck((f) => f))
    .default([...DEFAULT_CARD_FIELDS]),
  /** "Ver todas" → `/p/{slug}`; ficha → `/p/{slug}/propiedades/{id}`. */
  catalog_link: z.boolean().default(true),
  no_results: z.enum(NO_RESULTS_MODES).default('register_and_notify'),
})

// --- N5 Agendamiento ---------------------------------------------------------------------------
/** `full_name` es fijo: siempre se pide. */
export const SCHEDULING_REQUIRED_DATA = [
  'full_name',
  'document_id',
  'visitors_count',
  'email',
] as const
export const schedulingNodeSchema = z.object({
  /** Apagado: toma la hora deseada y escala a un asesor. */
  enabled: optional,
  duration_minutes: int(30, 120).default(60),
  buffer_minutes: int(0, 60).default(15),
  min_notice_hours: int(1, 72).default(2),
  horizon_days: int(1, 60).default(14),
  slots_to_offer: int(2, 5).default(3),
  required_data: z
    .array(z.enum(SCHEDULING_REQUIRED_DATA))
    .max(SCHEDULING_REQUIRED_DATA.length)
    .superRefine(uniqueCheck((f) => f))
    .refine((l) => l.includes('full_name'), 'El nombre completo siempre se pide')
    .default(['full_name', 'document_id']),
  allow_reschedule: z.boolean().default(true),
  max_reschedules: int(1, 3).default(2),
  allow_cancel: z.boolean().default(true),
  offer_rebook_on_cancel: z.boolean().default(true),
  /** Cancelar con menos horas que esto = cancelación tardía. */
  late_cancel_hours: int(6, 72).default(24),
  /**
   * la cita que agenda (o reprograma) el Empleado IA nace CONFIRMADA si la agenda ya validó
   * el cupo y el propietario no exige aprobación. Apagado (por defecto): queda «agendada» hasta
   * que el equipo la confirme.
   */
  auto_confirm: z.boolean().default(false),
  /**
   * Con `visitors_count`, ¿hace falta el nombre
   * y la cédula de CADA acompañante ANTES de agendar? Apagado (por defecto): agenda con los datos
   * de quien escribe y pide los de los acompañantes después, antes de la visita. Encendido: no agenda hasta tener sus NOMBRES; la cédula nunca
   * frena la cita.
   */
  companions_before_booking: z.boolean().default(false),
})

// --- N6 Recordatorios --------------------------------------------------------------------------
export const LATE_CANCEL_NOTIFY = ['advisor', 'advisor_and_admin'] as const
/** Horas antes de la visita del primer recordatorio (el de confirmación SÍ/NO) y del final. */
export const FIRST_REMINDER_HOURS = { min: 4, max: 72 } as const
export const FINAL_REMINDER_HOURS = { min: 1, max: 3 } as const
/**
 * el primero va `first_reminder_hours` antes y el final `final_reminder_hours` antes (el
 * primero siempre es anterior: su mínimo pasa el máximo del final). Si el primero quedaría a menos
 * de `min_gap_hours` de agendar (o del final), no sale y la confirmación pasa al final
 * (`messaging/appointments/reminder-plan.ts`).
 * Por defecto SOLO el final, 1 h antes y con el SÍ/NO; el primero queda apagado y la inmobiliaria puede
 * encenderlo. El final no sale si se agendó hace menos de `final_min_gap_minutes`, y un NO del
 * cliente cancela la visita solo si `decline_cancels` está encendido (si no, se avisa al asesor).
 * Cambiar estos valores por defecto exige subir `schema_version` (ver `migrate.ts`).
 */
export const remindersNodeSchema = z.object({
  /** Se apaga solo si Agendamiento está apagado. */
  enabled: optional,
  first_reminder: z.boolean().default(false),
  first_reminder_hours: int(FIRST_REMINDER_HOURS.min, FIRST_REMINDER_HOURS.max).default(24),
  ask_confirmation: z.boolean().default(true),
  final_reminder: z.boolean().default(true),
  final_reminder_hours: int(FINAL_REMINDER_HOURS.min, FINAL_REMINDER_HOURS.max).default(1),
  min_gap_hours: int(1, 24).default(8),
  /** el final no sale si se agendó hace menos de esto (el cliente tiene todo fresco). */
  final_min_gap_minutes: int(15, 180).default(60),
  /** un NO al recordatorio cancela la visita sola (apagado: sigue agendada y se avisa). */
  decline_cancels: z.boolean().default(false),
  /**
   * la confirmación ofrece «Sí, voy» / «Reprogramar» (botones por la API oficial dentro de
   * 24 h, menú numerado por QR) en vez del SÍ/NO. «Reprogramar» deja la cita agendada, avisa al
   * asesor y el Empleado IA la reagenda. Apagado por defecto (agregar un campo con su default no
   * cambia `schema_version`). Fuera de 24 h por Meta sale la plantilla aprobada SÍ/NO.
   */
  offer_reschedule: z.boolean().default(false),
  /**
   * si el cliente no responde al SÍ/NO, el equipo recibe un aviso para llamarlo. Sale una
   * sola vez por cita, `unconfirmed_alert_minutes` después de pedir la confirmación (por defecto
   * 30 min: con el final 1 h antes, el aviso llega 30 min antes de la visita, a tiempo de llamar).
   */
  unconfirmed_alert: z.boolean().default(true),
  unconfirmed_alert_minutes: int(10, 720).default(30),
  no_show_minutes: int(15, 120).default(30),
  no_show_alert_after: int(1, 5).default(2),
  late_cancel_notify: z.enum(LATE_CANCEL_NOTIFY).default('advisor_and_admin'),
})

// --- N7 Escalación -----------------------------------------------------------------------------
export const ESCALATION_REASONS = [
  'asks_for_human',
  'complaint',
  'negotiation',
  'sell_or_consign',
  'unanswered_question',
  'upset_client',
  'financing',
] as const
export type EscalationReason = (typeof ESCALATION_REASONS)[number]
/** Motivos que no se pueden desmarcar. */
export const FIXED_ESCALATION_REASONS: readonly EscalationReason[] = [
  'asks_for_human',
  'complaint',
  'negotiation',
]
export const escalationNodeSchema = z.object({
  enabled: required,
  reasons: z
    .array(z.enum(ESCALATION_REASONS))
    .max(ESCALATION_REASONS.length)
    .superRefine(uniqueCheck((r) => r))
    .refine(
      (l) => FIXED_ESCALATION_REASONS.every((r) => l.includes(r)),
      'Los motivos "pide una persona", "queja" y "negociación" siempre escalan',
    )
    .default(ESCALATION_REASONS.filter((r) => r !== 'financing')),
  client_message_guide: text(300).default(''),
  /** Pausa la IA en esa conversación al escalar (solo en escalaciones de traspaso). */
  pause_bot: z.boolean().default(true),
  /**
   * las escalaciones informativas (dato faltante, pregunta que debe confirmar un asesor)
   * avisan al equipo pero el Empleado IA SIGUE atendiendo y el chat no se marca como escalado.
   * Apagado: también pausan, como las de traspaso.
   */
  keep_active_on_info: z.boolean().default(true),
})
/** motivos de escalación que solo informan al equipo (no traspasan la conversación). */
export const INFORMATIONAL_ESCALATION_REASONS: readonly string[] = ['complex_question']
export const isInformationalEscalation = (reason: string): boolean =>
  INFORMATIONAL_ESCALATION_REASONS.includes(reason)

// --- N8 Conocimiento ---------------------------------------------------------------------------
export const KNOWLEDGE_PRECISIONS = ['strict', 'normal', 'broad'] as const
export type KnowledgePrecision = (typeof KNOWLEDGE_PRECISIONS)[number]
/** Umbral de similitud de cada precisión. */
export const KNOWLEDGE_PRECISION_THRESHOLD: Readonly<Record<KnowledgePrecision, number>> = {
  strict: 0.65,
  normal: 0.5,
  broad: 0.4,
}
export const KNOWLEDGE_USE_WHEN = ['when_asked', 'when_relevant'] as const
export const knowledgeNodeSchema = z.object({
  enabled: optional,
  precision: z.enum(KNOWLEDGE_PRECISIONS).default('normal'),
  top_k: int(1, 8).default(3),
  max_context_chars: int(500, 4000).default(2000),
  use_when: z.enum(KNOWLEDGE_USE_WHEN).default('when_relevant'),
  /** Troceado de los documentos: cambiarlo reindexa al publicar. */
  chunk_chars: int(500, 2000).default(1000),
  chunk_overlap: int(0, 300).default(150),
})

// --- N9 Memoria --------------------------------------------------------------------------------
export const MEMORY_DEPTHS = ['normal', 'wide'] as const
export type MemoryDepth = (typeof MEMORY_DEPTHS)[number]
/** Ventana literal de cada profundidad (la usan `memory.ts` y la IA). */
export const MEMORY_DEPTH_BUDGET: Readonly<
  Record<MemoryDepth, { tokens: number; messages: number }>
> = {
  // con DeepSeek (1M de contexto, caché de prefijos) la ventana crece: 40 mensajes reales
  // son ≈ 2 100 tokens, así que el límite efectivo era el número de mensajes, no los tokens.
  normal: { tokens: 12000, messages: 80 },
  wide: { tokens: 24000, messages: 120 },
}
export const memoryNodeSchema = z.object({
  enabled: required,
  depth: z.enum(MEMORY_DEPTHS).default('normal'),
})

/**
 * valores POR DEFECTO del antiabuso del asistente (nodo Reglas y límites). Se editan en el
 * panel (Asistente › Reglas y límites) y aplican en el siguiente mensaje al publicar; la API
 * los lee de la versión publicada (`messaging/abuse`). Nunca llegan a la IA.
 */
export const ABUSE_DEFAULTS = {
  abuse_protection: true,
  abuse_flood_messages: 15,
  abuse_repeated_messages: 5,
  abuse_cooldown_minutes: 30,
  /** intentos de manipulación en 30 min que pausan al asistente en ese chat. */
  abuse_manipulation_attempts: 4,
  ai_turns_per_hour: 20,
  ai_turns_per_day: 60,
  ai_turns_tenant_day: 2000,
} as const

/**
 * VENTANA antes de responder (junta los mensajes seguidos del cliente en un solo turno).
 *  - `reply_wait_min_seconds`: silencio tras el ÚLTIMO mensaje del cliente antes de pensar.
 *  - `reply_wait_max_seconds`: si al cumplirse el mínimo el cliente ESTÁ ESCRIBIENDO (presencia de
 *    WhatsApp por QR), se espera hasta este máximo; si deja de escribir antes, se responde ya.
 *  - `reply_wait_cap_seconds`: tope duro desde el PRIMER mensaje pendiente (antispam): aunque
 *    sigan llegando mensajes, al cumplirse corre UN turno con todo lo acumulado.
 * Los adjuntos ya no esperan 20 s fijos: el turno espera a que terminen de procesarse (descarga,
 * transcripción, descripción), con el mismo tope. Lo leen la API (`messaging/pipeline/wait.ts`).
 *
 * Tiempos de espera (que espere a que el cliente termine de escribir y responda
 * en uno solo): los mensajes seguidos del cliente llegaron con 5–14 s entre sí (mediana 9 s) y
 * el turno de la IA tarda 2,6–13,7 s (mediana 5,8 s). Con 5 s el segundo mensaje caía con el
 * turno ya en curso. 8 s de silencio cubren la mayoría ANTES de pensar (y lo que llegue mientras
 * piensa lo junta `pipeline/superseded.ts`): 8 + 5,8 ≈ 14 s cubiertos; la primera respuesta sale
 * a ~14 s, como una persona. Si escribe, se espera hasta 20 s; el tope sube a 45 s (≥ máximo).
 */
export const REPLY_WAIT_DEFAULTS = { min: 8, max: 20, cap: 45 } as const

/**
 * tope de seguridad de «sin respuesta». El Empleado IA puede decidir que un turno no
 * necesita respuesta (herramienta `sin_respuesta`: sin pausar ni escalar). Si lo decide en más de
 * estos turnos SEGUIDOS de la misma conversación, el siguiente «sin respuesta» se trata como
 * posible falla: nota interna y aviso al equipo, sin pausa ni escalación
 * (`messaging/pipeline/no-reply.ts`).
 */
export const NO_REPLY_STREAK_DEFAULT = 3

/** Campos del nodo Reglas que usa SOLO la API: `compileRuntime` los quita antes de la IA. */
export const API_ONLY_RULE_FIELDS = [
  ...Object.keys(ABUSE_DEFAULTS),
  // el detector de spam y su sensibilidad (la IA solo recibe o no `marcar_spam`).
  ...Object.keys(SPAM_DEFAULTS),
  'reply_wait_min_seconds',
  'reply_wait_max_seconds',
  'reply_wait_cap_seconds',
  'no_reply_max_streak',
] as (
  | keyof typeof ABUSE_DEFAULTS
  | keyof typeof SPAM_DEFAULTS
  | 'reply_wait_min_seconds'
  | 'reply_wait_max_seconds'
  | 'reply_wait_cap_seconds'
  | 'no_reply_max_streak'
)[]

// --- N10 Reglas --------------------------------------------------------------------------------
export const RULES_EXTRA_INSTRUCTIONS_MAX = 4000
const neverSaySchema = z.object({
  text: text(120).min(2, 'Mínimo 2 caracteres'),
  /** Con bloqueo, el filtro de salida quita la oración que lo contenga. */
  block_in_output: z.boolean().default(false),
})
export const rulesNodeSchema = z.object({
  enabled: required,
  never_say: z.array(neverSaySchema).max(20, 'Máximo 20 frases').default([]),
  out_of_scope: z
    .array(text(120).min(3, 'Mínimo 3 caracteres'))
    .max(10, 'Máximo 10 temas')
    .default([]),
  /** Instrucciones de la inmobiliaria: van DEBAJO del núcleo fijo, nunca lo reemplazan. */
  extra_instructions: text(RULES_EXTRA_INSTRUCTIONS_MAX).default(''),
  /** antiabuso (ráfagas, repetidos, otro bot) y topes de respuestas de IA (costo). */
  abuse_protection: z.boolean().default(ABUSE_DEFAULTS.abuse_protection),
  /** Mensajes del cliente en 2 min que cuentan como ráfaga. */
  abuse_flood_messages: int(8, 100).default(ABUSE_DEFAULTS.abuse_flood_messages),
  /** El mismo mensaje (o casi) en 15 min que cuenta como repetido. */
  abuse_repeated_messages: int(3, 30).default(ABUSE_DEFAULTS.abuse_repeated_messages),
  /** Minutos de pausa antes de reanudarse solo (ráfaga, repetidos, sin sentido, topes). */
  abuse_cooldown_minutes: int(5, 1440).default(ABUSE_DEFAULTS.abuse_cooldown_minutes),
  /** intentos de manipular al asistente (30 min) antes de pausarlo en ese chat. */
  abuse_manipulation_attempts: int(2, 20).default(ABUSE_DEFAULTS.abuse_manipulation_attempts),
  /** Respuestas de IA por conversación en 1 h y en 24 h. */
  ai_turns_per_hour: int(5, 500).default(ABUSE_DEFAULTS.ai_turns_per_hour),
  ai_turns_per_day: int(10, 2000).default(ABUSE_DEFAULTS.ai_turns_per_day),
  /** Respuestas de IA de toda la inmobiliaria en 24 h. */
  ai_turns_tenant_day: int(50, 100000).default(ABUSE_DEFAULTS.ai_turns_tenant_day),
  /**
   * detectar SPAM de contenido (promociones, estafas, phishing, cadenas, difusión) y dejar
   * de atenderlo sin escalar. Nunca marca a quien habla de inmuebles (ver `contracts/spam.ts`).
   */
  spam_protection: z.boolean().default(SPAM_DEFAULTS.spam_protection),
  /** Baja: solo lo evidente; alta: también lo dudoso con varias señales (siempre sin interés inmobiliario). */
  spam_sensitivity: z.enum(SPAM_SENSITIVITIES).default(SPAM_DEFAULTS.spam_sensitivity),
  /** ventana antes de responder (ver REPLY_WAIT_DEFAULTS); mínimo ≤ máximo ≤ tope. */
  reply_wait_min_seconds: int(1, 30).default(REPLY_WAIT_DEFAULTS.min),
  reply_wait_max_seconds: int(1, 60).default(REPLY_WAIT_DEFAULTS.max),
  reply_wait_cap_seconds: int(5, 120).default(REPLY_WAIT_DEFAULTS.cap),
  /** «sin respuesta» seguidos permitidos antes de avisar al equipo (ver NO_REPLY_STREAK_DEFAULT). */
  no_reply_max_streak: int(1, 10).default(NO_REPLY_STREAK_DEFAULT),
})

// --- N11 Tono ----------------------------------------------------------------------------------
export const ADDRESS_AS = ['tu', 'usted'] as const
export const EMOJI_LEVELS = ['none', 'few', 'normal'] as const
export const REGIONAL_STYLES = ['neutral', 'colombian'] as const
export const ANSWER_LENGTHS = ['short', 'medium'] as const
const styleExampleSchema = z.object({
  client: text(300).min(1, 'Escribe el mensaje del cliente'),
  assistant: text(300).min(1, 'Escribe la respuesta del Empleado IA'),
})
export const styleNodeSchema = z.object({
  enabled: required,
  address_as: z.enum(ADDRESS_AS).default('tu'),
  emojis: z.enum(EMOJI_LEVELS).default('few'),
  regional: z.enum(REGIONAL_STYLES).default('colombian'),
  length: z.enum(ANSWER_LENGTHS).default('short'),
  /** 1–5 → temperatura del modelo (`CREATIVITY_TEMPERATURE`). */
  creativity: int(1, 5).default(3),
  examples: z
    .array(styleExampleSchema)
    .max(5, 'Máximo 5 ejemplos')
    .default(DEFAULT_STYLE_EXAMPLES.map((e) => ({ ...e }))),
})

/** Esquema de cada nodo por id. */
export const ASSISTANT_NODE_SCHEMAS = {
  welcome: welcomeNodeSchema,
  hours: hoursNodeSchema,
  qualification: qualificationNodeSchema,
  search: searchNodeSchema,
  scheduling: schedulingNodeSchema,
  reminders: remindersNodeSchema,
  escalation: escalationNodeSchema,
  knowledge: knowledgeNodeSchema,
  memory: memoryNodeSchema,
  rules: rulesNodeSchema,
  style: styleNodeSchema,
} as const

export type AssistantNodes = {
  [K in keyof typeof ASSISTANT_NODE_SCHEMAS]: z.output<(typeof ASSISTANT_NODE_SCHEMAS)[K]>
}
