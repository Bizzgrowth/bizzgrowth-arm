import {
  LOCATION_PRECISIONS,
  MEDIA_KINDS,
  MEDIA_MODERATION_STATUSES,
  MODERATION_ALERT_STATUSES,
  type ModerationFlag,
  OPERATION_TYPES,
  PROPERTY_MEDIA_STATUSES,
  PROPERTY_MODERATION_STATUSES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { emptyTextArray, id, inList, timestamps } from './common'
import { tenants, users } from './tenants'
import { visitSchedules } from './visit-agenda'

/** Propietarios de inmuebles. `contact_phones` (bug O-2): lista `[{label, phone}]`. */
export const owners = pgTable(
  'owners',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    contactPhones: jsonb('contact_phones')
      .$type<{ label: string; phone: string }[]>()
      .notNull()
      .default([]),
    contactPreference: text('contact_preference')
      .array()
      .notNull()
      .default(sql`ARRAY['whatsapp']::text[]`),
    availabilityNotes: text('availability_notes'),
    requiresVisitApproval: boolean('requires_visit_approval').notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('idx_owners_tenant_phone').on(t.tenantId, t.phone),
    // listado por nombre en el orden del índice. `search_text` (columna generada de
    // la migración 0250, fuera de este esquema) al final: la búsqueda se evalúa sobre el índice.
    index('idx_owners_tenant_name').on(t.tenantId, sql`lower(${t.name})`, t.id, sql`search_text`),
    check('owners_contact_phones_is_array', sql`jsonb_typeof(contact_phones) = 'array'`),
  ],
)

export const ownerAvailability = pgTable(
  'owner_availability',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => owners.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    dayOfWeek: smallint('day_of_week').notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    check('owner_availability_check', sql`end_time > start_time`),
    check('owner_availability_day_of_week_check', sql`day_of_week >= 0 AND day_of_week <= 6`),
    index('idx_owner_availability_owner').on(t.ownerId).where(sql`is_active = true`),
    index('idx_owner_availability_tenant').on(t.tenantId),
  ],
)

/**
 * predicado de "publicable" del catálogo (activa, aprobada, con foto publicable, título y
 * precio o canon) como condición de los índices parciales públicos: con él en el índice, el
 * total del portal sale de un recorrido solo del índice (sin leer cada fila). Debe coincidir
 * con `complete` de modules/public/service.ts + el WHERE de la vista. el portal también
 * muestra las reservadas (con su cinta): `status IN ('active', 'reserved')`, el MISMO texto que
 * la vista de 0328 (el planificador solo usa el índice si el predicado coincide).
 */
const publicListable = sql`status IN ('active', 'reserved') AND moderation_status = 'approved' AND has_public_image AND btrim(title) <> '' AND (price > 0 OR coalesce(rent_price, 0) > 0)`

/**
 * Inmuebles. Dinero en NUMERIC(15,2) (v1 usaba 12,2 en `price`). Valores por defecto para
 * Colombia: COP / 'Colombia' (v1: MXN / 'México'). `property_code` lo asigna el trigger
 * con el contador por tenant; `view_count`/`last_viewed_at` cubren el bug P-1.
 */
export const properties = pgTable(
  'properties',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    propertyCode: text('property_code'),
    title: text('title').notNull(),
    description: text('description'),
    propertyType: text('property_type').notNull(),
    operationType: text('operation_type').notNull(),
    isForSale: boolean('is_for_sale').notNull().default(false),
    isForRent: boolean('is_for_rent').notNull().default(false),
    price: numeric('price', { precision: 15, scale: 2 }).notNull(),
    rentPrice: numeric('rent_price', { precision: 15, scale: 2 }),
    adminFee: numeric('admin_fee', { precision: 15, scale: 2 }),
    currency: text('currency').notNull().default('COP'),
    address: text('address').default(''),
    city: text('city').notNull(),
    state: text('state').notNull(),
    country: text('country').notNull().default('Colombia'),
    zone: text('zone'),
    latitude: numeric('latitude', { precision: 10, scale: 8 }),
    longitude: numeric('longitude', { precision: 11, scale: 8 }),
    /** Catálogo público: `approximate` (por defecto) publica un punto desplazado y un círculo. */
    locationPrecision: text('location_precision').notNull().default('approximate'),
    bedrooms: integer('bedrooms').default(0),
    bathrooms: numeric('bathrooms', { precision: 3, scale: 1 }).default('0'),
    parkingSpots: integer('parking_spots').default(0),
    /** cantidad de depósitos (cuarto útil; no es dinero). */
    storageRooms: integer('storage_rooms').notNull().default(0),
    totalArea: numeric('total_area', { precision: 10, scale: 2 }),
    builtArea: numeric('built_area', { precision: 10, scale: 2 }),
    yearBuilt: integer('year_built'),
    stratum: smallint('stratum'),
    amenities: text('amenities').array().notNull().default(emptyTextArray),
    images: text('images').array().notNull().default(emptyTextArray),
    videos: text('videos').array().notNull().default(emptyTextArray),
    /**
     * fotos y videos (URLs de `images`/`videos`) que el asistente puede enviar por WhatsApp,
     * en orden. Vacío = solo la portada y el enlace a la ficha. El trigger de 0338 la mantiene como
     * subconjunto: lo que se quita de la propiedad sale de la selección.
     */
    assistantMedia: text('assistant_media').array().notNull().default(emptyTextArray),
    status: text('status').notNull().default('active'),
    isFeatured: boolean('is_featured').notNull().default(false),
    viewCount: integer('view_count').notNull().default(0),
    lastViewedAt: timestamp('last_viewed_at', { withTimezone: true }),
    ownerId: uuid('owner_id').references(() => owners.id, { onDelete: 'set null' }),
    contactForVisits: uuid('contact_for_visits').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** horario de visitas compartido (sala de ventas, edificio); null = sin restricción propia. */
    visitScheduleId: uuid('visit_schedule_id').references(() => visitSchedules.id, {
      onDelete: 'set null',
    }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    /**
     * Moderación: `approved` = publicada (siempre al crearla, sin
     * revisión previa); `hidden` = OCULTADA A MANO por la plataforma con `moderation_reason`
     * (la inmobiliaria la ve). Solo la plataforma (app_admin) oculta o vuelve a mostrar: el
     * trigger `properties_moderation_guard` lo impone para app_user. `blocked` = no se
     * publica porque usa una foto/video con `blocks_publication`; lo fija y lo quita SOLO la base
     * (triggers de 0294) según su multimedia: al quitar o reemplazar el archivo vuelve a
     * `approved` sola. Todo lo publicable sigue filtrando `moderation_status = 'approved'`.
     */
    moderationStatus: text('moderation_status').notNull().default('approved'),
    moderationReason: text('moderation_reason'),
    /** Hallazgos automáticos vigentes (reglas e IA), `[{code,severity,field,message,source}]`: alertas y consejos. */
    moderationFlags: jsonb('moderation_flags').$type<ModerationFlag[]>().notNull().default([]),
    moderatedAt: timestamp('moderated_at', { withTimezone: true }),
    /** Superadministrador que la ocultó o la volvió a mostrar (usuario de auth; null si se borra). */
    moderatedBy: uuid('moderated_by').references(() => user.id, { onDelete: 'set null' }),
    /**
     * alerta para la plataforma. `open` = hay alertas que el superadmin no ha revisado
     * (hallazgos `warning` nuevos, o una propiedad oculta que la inmobiliaria editó); `reviewed` =
     * revisadas; null = sin alertas. Solo la plataforma la marca `reviewed` (trigger).
     */
    alertStatus: text('alert_status'),
    alertReviewedAt: timestamp('alert_reviewed_at', { withTimezone: true }),
    alertReviewedBy: uuid('alert_reviewed_by').references(() => user.id, { onDelete: 'set null' }),
    /**
     * tiene al menos UNA foto publicable (URL externa, o procesada con su multimedia
     * `ready` y aprobada). La mantienen triggers (migración 0222) al cambiar `images` o el estado
     * de `property_media`; el portal filtra por ella en vez de recalcular las fotos de cada fila.
     */
    hasPublicImage: boolean('has_public_image').notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    check(
      'properties_moderation_status_check',
      inList('moderation_status', PROPERTY_MODERATION_STATUSES),
    ),
    index('idx_properties_moderation_pending')
      .on(t.moderationStatus, t.updatedAt)
      .where(sql`moderation_status <> 'approved'`),
    check('properties_alert_status_check', inList('alert_status', MODERATION_ALERT_STATUSES)),
    // Alertas sin revisar (contador del menú de la consola y su lista).
    index('idx_properties_alert_open').on(t.updatedAt).where(sql`alert_status = 'open'`),
    check('properties_operation_type_check', inList('operation_type', OPERATION_TYPES)),
    check('properties_property_type_check', inList('property_type', PROPERTY_TYPES)),
    check('properties_status_check', inList('status', PROPERTY_STATUSES)),
    check('properties_location_precision_check', inList('location_precision', LOCATION_PRECISIONS)),
    check('properties_stratum_check', sql`stratum >= 1 AND stratum <= 6`),
    check('properties_view_count_check', sql`view_count >= 0`),
    check('properties_storage_rooms_check', sql`storage_rooms >= 0 AND storage_rooms <= 100`),
    unique('properties_tenant_code_key').on(t.tenantId, t.propertyCode),
    index('idx_properties_compound').on(
      t.tenantId,
      t.status,
      t.propertyType,
      t.operationType,
      t.city,
    ),
    index('idx_properties_owner_id').on(t.ownerId),
    index('idx_properties_visit_schedule')
      .on(t.visitScheduleId)
      .where(sql`visit_schedule_id IS NOT NULL`),
    // el listado del panel lee en orden (sin ordenar el tenant entero).
    index('idx_properties_tenant_created').on(
      t.tenantId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    // se retiró `idx_properties_search` (texto completo): ninguna consulta lo usaba. Las
    // búsquedas `%texto%` no pueden usar índices de trigramas bajo RLS (ver ESCALA.md §4). Se
    // comparan con LIKE las columnas generadas `search_text`/`search_address` (migración 0250,
    // fuera de este esquema); la descripción (hasta 10 000 caracteres) no cabe en un btree.
    // portal y catálogo público leen en el orden pedido (destacadas/recientes) solo entre
    // las publicables, sin recorrer todo el catálogo; `images` (GIN) para el trigger del flag.
    index('idx_properties_public_featured')
      .on(
        t.isFeatured.desc().nullsFirst(),
        t.createdAt.desc().nullsFirst(),
        t.id.desc().nullsFirst(),
      )
      .where(publicListable),
    index('idx_properties_public_recent')
      .on(t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(publicListable),
    index('idx_properties_public_tenant_featured')
      .on(
        t.tenantId,
        t.isFeatured.desc().nullsFirst(),
        t.createdAt.desc().nullsFirst(),
        t.id.desc().nullsFirst(),
      )
      .where(publicListable),
    index('idx_properties_images').using('gin', t.images),
  ],
)

/** Una versión por ancho guardada en `property_media.variants` (clave de storage + tamaño). */
export interface StoredMediaVariant {
  key: string
  width: number
  height: number
}

/**
 * Fotos y videos subidos para propiedades, con su procesamiento en segundo plano (servicio
 * `media`: ffmpeg + libvips). `url` es la versión principal y es lo que se guarda en
 * `properties.images`/`videos` (las copias duplicadas comparten URL: la relación es por URL
 * dentro del tenant, no por propiedad). Las claves `*_key` apuntan al storage; las URLs públicas
 * se derivan con `storage.urlFor`. `source_key` (original) se borra al terminar bien.
 */
export const propertyMedia = pgTable(
  'property_media',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('processing'),
    url: text('url').notNull(),
    storageKey: text('storage_key').notNull(),
    sourceKey: text('source_key'),
    thumbKey: text('thumb_key'),
    posterKey: text('poster_key'),
    whatsappKey: text('whatsapp_key'),
    /**
     * Versiones WebP por ancho, de menor a mayor (fotos: de la foto, la mayor puede ser la
     * principal; videos: del póster). Las genera el servicio `media` (también el relleno de las
     * fotos del seed y URLs heredadas). Vacío = solo existe `url` (la web la usa tal cual).
     */
    variants: jsonb('variants').$type<StoredMediaVariant[]>().notNull().default([]),
    /** Playlist maestra HLS (fMP4, 360–1080p) del video; null = solo MP4. */
    hlsKey: text('hls_key'),
    /** Subida tus de origen (idempotencia de `POST /media/complete`). */
    uploadId: text('upload_id'),
    originalName: text('original_name'),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    outputBytes: bigint('output_bytes', { mode: 'number' }),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    progress: smallint('progress').notNull().default(0),
    error: text('error'),
    attempts: smallint('attempts').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    /**
     * Moderación: `pending` (sin clasificar), `approved` (publicable, también con
     * alerta de confianza media) o `rejected` (OCULTA: contenido adulto de alta confianza u
     * ocultada a mano por la plataforma; no se publica ni se sirve). Las filas anteriores a la
     * moderación quedan `approved`. Las versiones públicas solo existen si está aprobada.
     */
    moderationStatus: text('moderation_status').notNull().default('approved'),
    /** Probabilidad de contenido adulto del clasificador (0–1; máximo de los cuadros en video). */
    moderationScore: real('moderation_score'),
    /** Aviso en español que ve la inmobiliaria (por qué se ocultó o por qué tiene alerta). */
    moderationReason: text('moderation_reason'),
    moderatedAt: timestamp('moderated_at', { withTimezone: true }),
    /** Superadministrador que la ocultó o la volvió a mostrar (null = decisión automática). */
    moderatedBy: uuid('moderated_by').references(() => user.id, { onDelete: 'set null' }),
    /**
     * contenido adulto de ALTA confianza según el filtro automático (`rejected` del
     * servicio `media`): la propiedad que use esta URL no se publica (`blocked`). Una ocultación
     * manual de la plataforma no bloquea; "volver a mostrar" lo quita. Solo lo escriben el
     * servicio `media` y la plataforma (trigger `property_media_moderation_guard`).
     */
    blocksPublication: boolean('blocks_publication').notNull().default(false),
    /**
     * foto editada o creada con IA por el copiloto (honestidad comercial: la ficha pública
     * puede mostrar «Foto editada con IA» si la inmobiliaria lo activa).
     */
    aiEdited: boolean('ai_edited').notNull().default(false),
    /** alerta para la plataforma (`open` sin revisar, `reviewed`, null = sin alerta). */
    alertStatus: text('alert_status'),
    alertReviewedAt: timestamp('alert_reviewed_at', { withTimezone: true }),
    alertReviewedBy: uuid('alert_reviewed_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    check(
      'property_media_moderation_status_check',
      inList('moderation_status', MEDIA_MODERATION_STATUSES),
    ),
    index('idx_property_media_moderation')
      .on(t.moderationStatus, t.createdAt)
      .where(sql`moderation_status = 'rejected'`),
    check('property_media_alert_status_check', inList('alert_status', MODERATION_ALERT_STATUSES)),
    index('idx_property_media_alert_open').on(t.createdAt).where(sql`alert_status = 'open'`),
    check('property_media_kind_check', inList('kind', MEDIA_KINDS)),
    check('property_media_status_check', inList('status', PROPERTY_MEDIA_STATUSES)),
    check('property_media_progress_check', sql`progress >= 0 AND progress <= 100`),
    check('property_media_size_check', sql`size_bytes >= 0`),
    uniqueIndex('idx_property_media_tenant_url').on(t.tenantId, t.url),
    uniqueIndex('idx_property_media_upload').on(t.uploadId),
    index('idx_property_media_tenant_status').on(t.tenantId, t.status, t.createdAt),
  ],
)
