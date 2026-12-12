import { COPILOT_ACTION_KINDS, COPILOT_MEMBER_STATUSES } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { aiAlertTargets } from './ai-alerts'
import { user } from './auth'
import { id, inList, timestamps } from './common'
import { propertyMedia } from './properties'
import { tenants, users } from './tenants'

const tz = { withTimezone: true } as const

/*
 * COPILOTO DEL EQUIPO POR WHATSAPP (docs/arquitectura/COPILOTO.md). Dónde atiende lo dicen
 * los destinos de los avisos con el tema `copilot`; a QUIÉN, esta lista (nada en código).
 */

/**
 * Personas autorizadas de cada inmobiliaria. Se reconocen por celular (E.164) o por LID (número
 * oculto de WhatsApp, que el copiloto aprende). `excluded` = se ignora aunque esté en el grupo.
 * `can_query`: consultar fichas, citas y chats y mejorar textos; `can_edit`: además editar
 * apartamentos y enviar mensajes a los clientes. La gestiona solo el admin.
 */
export const copilotMembers = pgTable(
  'copilot_members',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    phone: text('phone'),
    /**
     * el celular lo APRENDIÓ el copiloto (no lo escribió el admin). «Desconectar WhatsApp»
     * borra el LID y el celular aprendido; el que registró el admin se conserva.
     */
    phoneLearned: boolean('phone_learned').notNull().default(false),
    lid: text('lid'),
    status: text('status').notNull().default('authorized'),
    canQuery: boolean('can_query').notNull().default(true),
    canEdit: boolean('can_edit').notNull().default(false),
    /**
     * permisos PROPIOS de imágenes con IA (apagados por defecto, también para las personas que
     * ya existían): crear y editar (gasta saldo) y analizar (describir o revisar una foto).
     */
    canImages: boolean('can_images').notNull().default(false),
    canAnalyze: boolean('can_analyze').notNull().default(false),
    /** Usuario del equipo al que corresponde (solo para reconocerlo y firmar la auditoría). */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    lastSeenAt: timestamp('last_seen_at', tz),
    createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    check('copilot_members_status_check', inList('status', COPILOT_MEMBER_STATUSES)),
    // sin celular ni LID = «falta conectar» (tras «Desconectar WhatsApp»); el panel exige uno
    // al crear y el código de vinculación lo completa.
    check('copilot_members_phone_check', sql`phone IS NULL OR phone ~ '^\\+[1-9][0-9]{7,14}$'`),
    check('copilot_members_lid_check', sql`lid IS NULL OR lid ~ '^[0-9]{5,25}$'`),
    check('copilot_members_name_check', sql`length(name) BETWEEN 1 AND 80`),
    uniqueIndex('copilot_members_tenant_phone_key').on(t.tenantId, t.phone),
    uniqueIndex('copilot_members_tenant_lid_key').on(t.tenantId, t.lid),
  ],
)

export const COPILOT_ACTION_STATUSES = [
  'pending',
  'applied',
  'cancelled',
  'expired',
  'failed',
  'superseded',
] as const

/**
 * Propuestas que esperan el SÍ (editar un apartamento, enviar un mensaje, reactivar la IA…). Una
 * pendiente por persona y chat: corregirla la ACTUALIZA. Solo la persona que la pidió la confirma,
 * antes de `expires_at`. `summary_message_id` = id en WhatsApp del resumen (para el SÍ citándolo).
 * Escribe solo el sistema.
 */
export const copilotActions = pgTable(
  'copilot_actions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    targetId: uuid('target_id').references(() => aiAlertTargets.id, { onDelete: 'set null' }),
    /** Grupo (`…@g.us`) o clave del celular registrado. */
    chat: text('chat').notNull(),
    /**
     * (0486): quitar a una persona ya NO borra sus propuestas (historial de auditoría): la
     * referencia queda en null.
     */
    memberId: uuid('member_id').references(() => copilotMembers.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    summaryMessageId: text('summary_message_id'),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', tz).notNull(),
    resolvedAt: timestamp('resolved_at', tz),
    /** Resultado o motivo (texto propio, sin datos del proveedor). */
    result: text('result'),
    ...timestamps(),
  },
  (t) => [
    check('copilot_actions_kind_check', inList('kind', COPILOT_ACTION_KINDS)),
    check('copilot_actions_status_check', inList('status', COPILOT_ACTION_STATUSES)),
    uniqueIndex('copilot_actions_one_pending_key')
      .on(t.tenantId, t.chat, t.memberId)
      .where(sql`status = 'pending'`),
    index('idx_copilot_actions_summary').on(t.tenantId, t.summaryMessageId),
  ],
)

export const COPILOT_MESSAGE_STATUSES = ['handled', 'ignored', 'error', 'sent'] as const

/**
 * Bitácora corta del copiloto por chat: lo que le pidieron las personas autorizadas y lo que
 * respondió (memoria de la conversación, ids propios para reconocer cuándo le responden y límite
 * de mensajes por minuto). De quien NO está autorizado se guarda solo quién fue (nunca el texto),
 * para que el admin lo pueda autorizar. Escribe solo el sistema.
 */
export const copilotMessages = pgTable(
  'copilot_messages',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    chat: text('chat').notNull(),
    /** línea (canal) por la que salió una respuesta del copiloto (sin FK: bitácora). */
    channelId: uuid('channel_id'),
    memberId: uuid('member_id').references(() => copilotMembers.id, { onDelete: 'set null' }),
    direction: text('direction').notNull(),
    providerMessageId: text('provider_message_id'),
    senderPhone: text('sender_phone'),
    senderLid: text('sender_lid'),
    senderName: text('sender_name'),
    text: text('text'),
    /**
     * Foto (o documento con imagen) que una persona AUTORIZADA envió sin mencionar al copiloto:
     * solo la referencia en WhatsApp (`{id, mime, kind}`), nunca el archivo. Se junta con el pedido
     * que llegue en los minutos siguientes («agrega estas fotos al 406»).
     */
    media: jsonb('media'),
    /**
     * (0490): lo que se MUESTRA en la Bandeja › Copiloto además del texto: la nota de voz que
     * mandó la persona (audio guardado en el almacenamiento PRIVADO, `<tenant>/whatsapp/…`; su
     * transcripción es `text`) o una foto de un apartamento que el copiloto envió («muéstrame la
     * 3»: URL pública de la propiedad). Ver `CopilotAttachment` (modules/copilot/store.ts).
     */
    attachment: jsonb('attachment'),
    /**
     * (0496): nota corta que viaja a la IA como memoria del chat en lugar de `text` (que es lo
     * que se envió de verdad y lo que ven la Bandeja y la auditoría), p. ej. «(Le di los datos
     * clave de Apto 101.)». Solo en respuestas del copiloto; null = la memoria usa `text`.
     */
    memoryText: text('memory_text'),
    status: text('status').notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  },
  (t) => [
    check('copilot_messages_direction_check', inList('direction', ['in', 'out'])),
    check('copilot_messages_status_check', inList('status', COPILOT_MESSAGE_STATUSES)),
    check('copilot_messages_text_check', sql`text IS NULL OR length(text) <= 4000`),
    index('idx_copilot_messages_chat').on(t.tenantId, t.chat, t.createdAt),
    index('idx_copilot_messages_provider').on(t.tenantId, t.providerMessageId),
  ],
)

/**
 * Fotos que entraron por el copiloto: cuando el servicio `media` termina y la moderación la marca
 * como inadecuada (o no se pudo procesar) se avisa a la persona en el chat de origen
 * (`modules/copilot/photo-results.ts`). Escribe solo el sistema.
 */
export const copilotMedia = pgTable(
  'copilot_media',
  {
    mediaId: uuid('media_id')
      .primaryKey()
      .references(() => propertyMedia.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id').references(() => copilotMembers.id, { onDelete: 'set null' }),
    chat: text('chat').notNull(),
    memberName: text('member_name'),
    propertyTitle: text('property_title').notNull(),
    /**
     * (0490): id en WhatsApp de la foto de origen (`MediaRef.id`): enlaza la foto que mandó la
     * persona (y la de la propuesta) con la que quedó guardada en el apartamento.
     */
    sourceRef: text('source_ref'),
    /** Número de la foto en el pedido (1 = la primera que mandó). */
    position: smallint('position').notNull(),
    notifiedAt: timestamp('notified_at', tz),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  },
  (t) => [
    index('idx_copilot_media_tenant').on(t.tenantId),
    index('idx_copilot_media_pending').on(t.createdAt).where(sql`notified_at IS NULL`),
  ],
)

export const COPILOT_TRACE_KINDS = ['turn', 'filtered'] as const

/**
 * (0490): TRAZA DE LA IA de cada pedido al copiloto (como la del Empleado IA en los chats de
 * clientes): intención, consultas, propuestas, reintento, errores con su código y referencia,
 * tiempo y consumo, y los descartes del filtro de una persona ya reconocida. Solo metadatos (nunca
 * el texto del pedido ni datos de clientes). `request_id` = id en WhatsApp del pedido (enlaza con
 * `copilot_messages.provider_message_id`); `filtered` = descartado antes del turno (no hay mensaje
 * guardado: se muestra suelto en el hilo). Escribe solo el sistema; lee el admin; de solo agregar.
 */
export const copilotTurnTraces = pgTable(
  'copilot_turn_traces',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    chat: text('chat').notNull(),
    memberId: uuid('member_id').references(() => copilotMembers.id, { onDelete: 'set null' }),
    requestId: text('request_id'),
    kind: text('kind').notNull(),
    /** `{ steps: StepNote[] }` (lib/step-trace.ts). */
    trace: jsonb('trace').notNull(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  },
  (t) => [
    check('copilot_turn_traces_kind_check', inList('kind', COPILOT_TRACE_KINDS)),
    index('idx_copilot_turn_traces_chat').on(t.tenantId, t.chat, t.createdAt),
    index('idx_copilot_turn_traces_request').on(t.tenantId, t.requestId),
  ],
)
