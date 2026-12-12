/**
 * Valores permitidos de las columnas con CHECK. FUENTE ÚNICA: el esquema Drizzle de la API
 * (`apps/api/src/db/schema`) los importa desde aquí para generar los CHECK, y los esquemas
 * Zod de este paquete los usan para validar. Cambiar un valor exige una migración nueva.
 * Mismos valores que el esquema v1 salvo donde se indica.
 */

export const USER_ROLES = ['admin', 'agent', 'read_only'] as const
/**
 * Planes que acepta la BD (CHECK de `tenants.plan` y `subscriptions.plan`). 'premium' es
 * heredado de v1 y NO está en el catálogo vigente (`PLAN_CATALOG`, billing.ts), que hoy solo
 * ofrece 'esencial'. Agregar un plan = sumarlo aquí (+ migración del CHECK) y al catálogo.
 */
export const TENANT_PLANS = ['esencial', 'premium'] as const

/** `warehouse` (bodega) (migración del CHECK `properties_property_type_check`). */
export const PROPERTY_TYPES = [
  'house',
  'apartment',
  'land',
  'commercial',
  'office',
  'warehouse',
] as const
export const OPERATION_TYPES = ['sale', 'rent'] as const
/**
 * Estado comercial de la propiedad. `reserved` («Reservada»): sigue en el portal con su
 * cinta y sin formularios de contacto, el asistente no la ofrece ni agenda visitas y Wasi la
 * retira. Es otro eje que `moderation_status`.
 */
export const PROPERTY_STATUSES = ['active', 'reserved', 'inactive', 'sold', 'rented'] as const
/** estados que se ven en el portal (las vendidas, arrendadas e inactivas desaparecen). */
export const PUBLIC_PROPERTY_STATUSES = ['active', 'reserved'] as const

/** Precisión con la que el catálogo público muestra la ubicación. */
export const LOCATION_PRECISIONS = ['exact', 'approximate'] as const

export const LEAD_STATUSES = [
  'new',
  'qualified',
  'contacted',
  'interested',
  'negotiating',
  'won',
  'lost',
] as const
/**
 * estados de cierre. Solo una persona del equipo los pone; el asistente deja una
 * sugerencia con evidencia (`lead_close_suggestions`) que el equipo confirma o descarta.
 */
export const LEAD_CLOSING_STATUSES = ['won', 'lost'] as const
/** Ciclo de una sugerencia de cierre del asistente. */
export const LEAD_CLOSE_SUGGESTION_STATUSES = ['pending', 'confirmed', 'dismissed'] as const
/**
 * señal que verificó al cliente (`leads.verified_via`). `origin`: llegó por un canal que
 * ya lo identifica (WhatsApp, Instagram, Messenger, alta manual); `whatsapp_reply`: escribió por
 * WhatsApp; `appointment`: tiene una cita confirmada o realizada; `advisor`: un asesor lo validó.
 * Los "Me interesa" del portal nacen sin verificar (`verified_at` nulo).
 */
export const LEAD_VERIFICATION_SIGNALS = [
  'origin',
  'whatsapp_reply',
  'appointment',
  'advisor',
] as const
/**
 * de dónde salió `leads.name`. `client`: lo dio el cliente (al asistente o en un
 * formulario); `agent`: lo escribió alguien del equipo; `import`: importación masiva; `profile`:
 * nombre del perfil de WhatsApp/Instagram/Messenger (no se usa para `name`: va en
 * `profile_name`, que solo ve el equipo). El asistente solo recibe el nombre si NO es `profile`.
 */
export const LEAD_NAME_SOURCES = ['profile', 'client', 'agent', 'import'] as const
export type LeadNameSource = (typeof LEAD_NAME_SOURCES)[number]

/** 'instagram' y 'messenger' (canales de Meta) desde los conectores de mensajería. */
export const LEAD_SOURCES = [
  'whatsapp',
  'web',
  'manual',
  'referral',
  'instagram',
  'messenger',
  // chat nuevo que abrió un asesor desde la Bandeja (el cliente no escribió primero).
  'advisor',
] as const

export const CONVERSATION_STATUSES = ['active', 'escalated', 'closed'] as const
export const MESSAGE_ROLES = ['user', 'assistant', 'system'] as const

export const APPOINTMENT_STATUSES = [
  'scheduled',
  'confirmed',
  'completed',
  'cancelled',
  'no_show',
  'pending_approval',
  'escalated',
] as const

export const ESCALATION_PRIORITIES = ['normal', 'high', 'critical'] as const
export const ESCALATION_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const
export const ESCALATION_ORIGINS = ['manual', 'automatic'] as const
export const ESCALATION_CATEGORIES = [
  'plomeria',
  'electricidad',
  'estructura',
  'cerrajeria',
  'fumigacion',
  'electrodomesticos',
  'otro',
] as const

/** Nuevo en v2 (v1 no tenía CHECK): valores usados por el código v1. */
export const DOCUMENT_STATUSES = ['pending', 'processing', 'ready', 'error'] as const

export const SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'past_due',
  'canceled',
  'incomplete',
  'incomplete_expired',
  'unpaid',
  'paused',
] as const

export const AUTOMATION_TYPES = [
  'reminders',
  'retry_queue',
  'auto_despause',
  'unanswered_escalation',
  'expire_approvals',
  'followup',
  // Automatizaciones del Empleado IA hacia clientes (apagadas por defecto).
  'cold_followup',
  'visit_survey',
] as const

/** v2 agrega 'twilio_whatsapp' (nuevo proveedor). */
export const NOTIFICATION_CHANNELS = [
  'meta_whatsapp',
  'evolution_whatsapp',
  'twilio_whatsapp',
  'email',
  'instagram',
  'messenger',
] as const
export const NOTIFICATION_RECIPIENT_TYPES = ['client', 'agent', 'admin'] as const
export const NOTIFICATION_RELATED_TYPES = [
  'appointment',
  'escalation',
  'reminder',
  'availability_inquiry',
  // aviso al propietario al reservar la propiedad (idempotencia por propiedad y fecha).
  'property',
] as const
export const NOTIFICATION_STATUSES = ['pending', 'sent', 'failed'] as const

export const PENDING_FAILURE_TYPES = ['log_conversation', 'send_whatsapp', 'both'] as const
export const PENDING_ROLES = ['user', 'assistant'] as const
export const PENDING_STATUSES = ['pending', 'retrying', 'resolved', 'dead'] as const

export const DASHBOARD_CHAT_ROLES = ['user', 'assistant'] as const

// --- Nuevas en v2 ---
export const WHATSAPP_PROVIDERS = ['evolution', 'meta', 'twilio'] as const
/**
 * Canales de mensajería (tipo de canal). WhatsApp tiene 3 proveedores; Instagram Direct y
 * Messenger usan la plataforma de mensajería de Meta (un proveedor cada uno).
 */
export const CHANNEL_TYPES = ['whatsapp', 'instagram', 'messenger'] as const
/** Proveedores de mensajería de cualquier canal (`whatsapp_channels.provider`). */
export const MESSAGING_PROVIDERS = [...WHATSAPP_PROVIDERS, 'instagram', 'messenger'] as const
export const WHATSAPP_CHANNEL_STATUSES = [
  'disconnected',
  'connecting',
  'connected',
  'error',
] as const
export const INTEGRATION_KINDS = [
  'wasi',
  'notion',
  'stripe',
  'email',
  'twilio',
  'meta_app',
  'elevenlabs',
] as const
/** proveedores externos que reciben las propiedades (`external_sync_refs.provider`). */
export const EXTERNAL_SYNC_PROVIDERS = ['wasi', 'notion'] as const
/** qué se sincroniza (`external_sync_refs.entity`). */
export const EXTERNAL_SYNC_ENTITIES = ['property', 'owner'] as const
/**
 * estado del enlace externo. `pending` = en cola o esperando fotos; `synced` = al día;
 * `error` = falló (ver `last_error`); `removed` = retirada/archivada en el proveedor.
 */
export const EXTERNAL_SYNC_STATUSES = ['pending', 'synced', 'error', 'removed'] as const
/**
 * origen de una versión del asistente: `seed` (siembra desde la configuración anterior),
 * `publish` (publicar el borrador) o `restore` (volver a una versión: copia nueva).
 */
export const ASSISTANT_VERSION_SOURCES = ['seed', 'publish', 'restore'] as const
/** `platform`: acción de la consola de plataforma (superadministración). */
export const AUDIT_ACTOR_TYPES = ['user', 'system', 'api_key', 'platform'] as const

// --- Solo de aplicación (sin CHECK en BD) ---
/** Preferencias de contacto de un propietario (`owners.contact_preference`). */
export const CONTACT_PREFERENCES = ['whatsapp', 'call', 'email'] as const
/** Urgencia declarada por el lead (`leads.preferences.urgency`). */
export const LEAD_URGENCIES = ['low', 'medium', 'high'] as const
/** Motivos estables que envía el agente al escalar (más texto libre en manuales). */
export const ESCALATION_REASON_CODES = [
  'user_request',
  'complex_question',
  'complaint',
  'negotiation',
  'timeout',
  'frustration',
  'closing',
  'unanswered',
  'other',
  // el titular pidió revocar la autorización o suprimir sus datos (Ley 1581).
  'data_rights',
  // el antiabuso (o el propio asistente) pausó la conversación: que una persona la vea.
  'assistant_paused',
] as const
/**
 * motivos con que el ANTIABUSO pausa al asistente en una conversación
 * (`conversations.bot_paused_reason`; los demás motivos son `manual`, `taken`, `escalation`…).
 * `agent_pause` = lo decidió el propio asistente con la herramienta `pausar_conversacion`.
 */
export const ASSISTANT_PAUSE_REASONS = [
  'flood',
  'repeated',
  'gibberish',
  'bot_detected',
  'budget',
  'agent_pause',
  // insiste en manipular al asistente (cambiar sus reglas, sacar el prompt o datos privados).
  'manipulation',
  // spam de contenido (promociones, estafas, phishing, cadenas, difusión, bots de empresas):
  // no se responde más, sin escalar; «No es spam» en la Bandeja lo reactiva (`messaging/spam`).
  'spam',
] as const
/** Alcances de las claves API M2M. `*` = todos. */
export const API_KEY_SCOPES = ['read', 'write', '*'] as const
/** Pasos del pipeline registrados en `monitor_process_logs.step`. */
export const MONITOR_STEPS = [
  'received',
  'dedup_check',
  'tenant_lookup',
  'spam_check',
  'lead_context',
  'log_user_msg',
  'agent_done',
  'send_whatsapp',
  'send_media',
  'error',
] as const
export const MONITOR_STEP_STATUSES = ['ok', 'error', 'skipped', 'blocked'] as const
export const MONITOR_TEST_RUN_STATUSES = ['running', 'passed', 'failed', 'error'] as const

export type UserRole = (typeof USER_ROLES)[number]
export type TenantPlan = (typeof TENANT_PLANS)[number]
export type PropertyType = (typeof PROPERTY_TYPES)[number]
export type OperationType = (typeof OPERATION_TYPES)[number]
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number]
export type LocationPrecision = (typeof LOCATION_PRECISIONS)[number]
export type LeadStatus = (typeof LEAD_STATUSES)[number]
export type LeadSource = (typeof LEAD_SOURCES)[number]
export type LeadClosingStatus = (typeof LEAD_CLOSING_STATUSES)[number]
export type LeadCloseSuggestionStatus = (typeof LEAD_CLOSE_SUGGESTION_STATUSES)[number]
export type LeadVerificationSignal = (typeof LEAD_VERIFICATION_SIGNALS)[number]
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number]
export type MessageRole = (typeof MESSAGE_ROLES)[number]
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number]
export type EscalationPriority = (typeof ESCALATION_PRIORITIES)[number]
export type AssistantPauseReason = (typeof ASSISTANT_PAUSE_REASONS)[number]
export type EscalationStatus = (typeof ESCALATION_STATUSES)[number]
export type EscalationOrigin = (typeof ESCALATION_ORIGINS)[number]
export type EscalationCategory = (typeof ESCALATION_CATEGORIES)[number]
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number]
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]
export type AutomationType = (typeof AUTOMATION_TYPES)[number]
export type WhatsappProvider = (typeof WHATSAPP_PROVIDERS)[number]
export type ChannelType = (typeof CHANNEL_TYPES)[number]
export type MessagingProvider = (typeof MESSAGING_PROVIDERS)[number]
export type WhatsappChannelStatus = (typeof WHATSAPP_CHANNEL_STATUSES)[number]
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number]
export type ExternalSyncProvider = (typeof EXTERNAL_SYNC_PROVIDERS)[number]
export type ExternalSyncEntity = (typeof EXTERNAL_SYNC_ENTITIES)[number]
export type ExternalSyncStatus = (typeof EXTERNAL_SYNC_STATUSES)[number]
export type AssistantVersionSource = (typeof ASSISTANT_VERSION_SOURCES)[number]
