import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id, inList } from './common'
import { copilotMembers } from './copilot'
import { properties } from './properties'
import { tenants } from './tenants'

const tz = { withTimezone: true } as const

/** queued = encolado al servicio `media` · sent = enviado al chat · failed = no salió (con motivo). */
export const COPILOT_VIDEO_STATUSES = ['queued', 'sent', 'failed'] as const

/**
 * VIDEOS cortos para estados de WhatsApp / reels que pidió una persona del equipo al copiloto
 * («hazme un video del Mirador»). Lo arma el servicio `media` (ffmpeg, sin IA) con las fotos y los
 * datos reales de la ficha; el archivo queda en el almacenamiento PRIVADO del chat
 * (`<tenant>/whatsapp/copilot-videos/<id>.mp4`) y la API lo envía al MISMO chat al terminar. La fila
 * guarda a dónde se responde (chat, destino, línea), lo pedido (fotos, duración, texto destacado),
 * el resultado (tamaño, duración real, motivo de la falla) y sirve para el tope diario por
 * inmobiliaria. Escribe solo el sistema; leen los miembros de la inmobiliaria (RLS).
 */
export const copilotVideos = pgTable(
  'copilot_videos',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id').references(() => copilotMembers.id, { onDelete: 'set null' }),
    propertyId: uuid('property_id').references(() => properties.id, { onDelete: 'set null' }),
    /** Chat del pedido (grupo o directo) y a dónde se envía el video. */
    chat: text('chat').notNull(),
    replyTo: text('reply_to').notNull(),
    /** Línea por la que llegó el pedido (se responde por la misma). */
    channelId: uuid('channel_id'),
    /** Id en WhatsApp del mensaje que lo pidió. */
    requestId: text('request_id'),
    status: text('status').notNull().default('queued'),
    /** Lo pedido: posiciones de las fotos, segundos y el texto destacado (si lo dio la persona). */
    options: jsonb('options').$type<{
      photos: number[]
      seconds: number
      highlight: string | null
    }>(),
    storageKey: text('storage_key').notNull(),
    sizeBytes: integer('size_bytes'),
    durationMs: integer('duration_ms'),
    /** Motivo de la falla (para la persona, sin detalles internos). */
    error: text('error'),
    /** Id en WhatsApp del video enviado. */
    messageId: text('message_id'),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', tz),
  },
  (t) => [
    check('copilot_videos_status_check', inList('status', COPILOT_VIDEO_STATUSES)),
    check('copilot_videos_error_check', sql`error IS NULL OR length(error) <= 500`),
    index('idx_copilot_videos_day').on(t.tenantId, t.createdAt),
    index('idx_copilot_videos_queued').on(t.createdAt).where(sql`status = 'queued'`),
  ],
)
