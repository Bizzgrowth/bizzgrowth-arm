import { COPILOT_IMAGE_CHAIN_MAX } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { id, inList, timestamps } from './common'
import { copilotMembers } from './copilot'
import { properties, propertyMedia } from './properties'
import { tenants } from './tenants'

const tz = { withTimezone: true } as const

/** edit/create = con IA · copy = «vuelve a la versión 2» (sin IA) · crop = recorte (sin IA). */
export const COPILOT_IMAGE_KINDS = ['edit', 'create', 'copy', 'crop'] as const
/** preview = se generó y se envió · blocked = Google no la permitió · failed = no salió. */
export const COPILOT_IMAGE_STATUSES = ['preview', 'blocked', 'failed'] as const
/** De dónde salió: foto de una publicación, imagen del chat, otra vista previa o nada (crear). */
export const COPILOT_IMAGE_SOURCES = ['listing', 'chat', 'preview', 'none'] as const
export const COPILOT_IMAGE_CATEGORIES = ['cosmetic', 'staging', 'creative', 'format'] as const

/**
 * (0497): VERSIONES de imagen del copiloto, de SOLO AGREGAR. Cada fila es una vista previa
 * numerada por persona y chat («Vista previa 3 · basada en la 2 · de la foto 7 del Mirador»): su
 * archivo en el almacenamiento PRIVADO (`<tenant>/whatsapp/copilot-images/<id>.<ext>`), la versión
 * de la que nace (`parent_id`), el origen de la cadena (foto de publicación o del chat), la
 * instrucción, modelo, formato, tamaño y costo. Lo que pasa después (guardada en una publicación,
 * vencida, original recuperada) va en `copilot_image_events`. Cuenta para el tope diario (también
 * lo que Google bloqueó: la llamada se hizo). Escribe solo el sistema; lee el admin (RLS).
 */
export const copilotImages = pgTable(
  'copilot_images',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id').references(() => copilotMembers.id, { onDelete: 'set null' }),
    chat: text('chat').notNull(),
    /** Número de la vista previa en ese chat y para esa persona (1, 2, 3…). */
    number: integer('number').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull(),
    /** Versión de la que nace (ediciones sucesivas); null = primera de su cadena. */
    parentId: uuid('parent_id'),
    /** Primera versión de la cadena (ella misma si es la primera). */
    rootId: uuid('root_id'),
    sourceKind: text('source_kind').notNull(),
    propertyId: uuid('property_id').references(() => properties.id, { onDelete: 'set null' }),
    /** Foto de origen de la cadena: número en la publicación y su URL cuando se generó. */
    sourcePosition: smallint('source_position'),
    sourceUrl: text('source_url'),
    /** Imagen del chat de origen (id en WhatsApp). */
    sourceRef: text('source_ref'),
    instruction: text('instruction').notNull(),
    /** Instrucciones de toda la cadena (la primera primero): honestidad comercial al guardar. */
    instructions: jsonb('instructions').$type<string[]>().notNull().default([]),
    category: text('category').notNull(),
    aspectRatio: text('aspect_ratio'),
    width: integer('width'),
    height: integer('height'),
    storageKey: text('storage_key'),
    mimeType: text('mime_type'),
    sizeBytes: integer('size_bytes'),
    model: text('model'),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6, mode: 'number' }),
    /** Id en WhatsApp de la vista previa enviada (citarla = editar ESA). */
    messageId: text('message_id'),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  },
  (t) => [
    check('copilot_images_kind_check', inList('kind', COPILOT_IMAGE_KINDS)),
    check('copilot_images_status_check', inList('status', COPILOT_IMAGE_STATUSES)),
    check('copilot_images_source_check', inList('source_kind', COPILOT_IMAGE_SOURCES)),
    check('copilot_images_category_check', inList('category', COPILOT_IMAGE_CATEGORIES)),
    check('copilot_images_instruction_check', sql`length(instruction) <= 2000`),
    index('idx_copilot_images_thread').on(t.tenantId, t.chat, t.memberId, t.createdAt),
    index('idx_copilot_images_day').on(t.tenantId, t.createdAt),
    index('idx_copilot_images_message').on(t.tenantId, t.messageId),
    index('idx_copilot_images_source').on(t.tenantId, t.propertyId, t.sourceUrl),
  ],
)

export const COPILOT_IMAGE_EVENT_KINDS = ['saved', 'expired', 'restored'] as const

/**
 * (0497): lo que pasó con cada versión, de SOLO AGREGAR:
 *  - `saved`: quedó en una publicación (modo, posición, la foto nueva y la que REEMPLAZÓ: esa se
 *    conserva y se puede recuperar; la limpieza de huérfanas no la borra);
 *  - `restored`: «recupera la original» volvió a poner la foto reemplazada;
 *  - `expired`: la vista previa nunca guardada pasó sus días de retención y se borró su archivo.
 */
export const copilotImageEvents = pgTable(
  'copilot_image_events',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    imageId: uuid('image_id')
      .notNull()
      .references(() => copilotImages.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    memberId: uuid('member_id').references(() => copilotMembers.id, { onDelete: 'set null' }),
    propertyId: uuid('property_id').references(() => properties.id, { onDelete: 'set null' }),
    mediaId: uuid('media_id').references(() => propertyMedia.id, { onDelete: 'set null' }),
    mode: text('mode'),
    position: smallint('position'),
    savedUrl: text('saved_url'),
    replacedUrl: text('replaced_url'),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  },
  (t) => [
    check('copilot_image_events_kind_check', inList('kind', COPILOT_IMAGE_EVENT_KINDS)),
    index('idx_copilot_image_events_image').on(t.tenantId, t.imageId),
    index('idx_copilot_image_events_saved').on(t.tenantId, t.savedUrl),
    index('idx_copilot_image_events_replaced').on(t.tenantId, t.replacedUrl),
  ],
)

/**
 * «Modelo para imágenes» de la plataforma (Consola › IA): el principal y su respaldo de
 * Gemini Image, verificados al guardar. Sin filas = las imágenes no funcionan (nunca se supone un
 * modelo). Sin tenant: RLS forzada sin políticas, solo `app_admin` (como `ai_routing`).
 */
export const aiImageRouting = pgTable(
  'ai_image_routing',
  {
    position: smallint('position').primaryKey(),
    model: text('model').notNull(),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  () => [
    check(
      'ai_image_routing_position_check',
      sql.raw(`position BETWEEN 1 AND ${COPILOT_IMAGE_CHAIN_MAX}`),
    ),
    check('ai_image_routing_model_check', sql`length(model) BETWEEN 1 AND 200`),
  ],
)
