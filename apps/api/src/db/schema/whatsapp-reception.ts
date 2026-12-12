import { sql } from 'drizzle-orm'
import { check, index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenants } from './tenants'
import { whatsappChannels } from './whatsapp'

/**
 * Salud de RECEPCIÓN de una vía de WhatsApp por QR (Evolution). Una fila por vía.
 *
 * Tabla aparte de `whatsapp_channels` a propósito: `last_inbound_event_at` lo escribe el webhook
 * con mucha frecuencia (como máximo una vez cada ~20 s por vía) y aquí no dispara el trigger
 * `updated_at` de la vía ni compite por el bloqueo de su fila con los cambios de estado.
 *
 *  - `last_inbound_event_at`: último evento del webhook que PRUEBA que WhatsApp le entrega cosas
 *    a la sesión (mensaje de un cliente, confirmación de entrega/lectura, presencia). No cuentan
 *    `SEND_MESSAGE`, `CONNECTION_UPDATE` ni `QRCODE_UPDATED` (los genera Evolution solo).
 *  - Incidente abierto (`since` no nulo): `since` = hora del primer mensaje enviado que se quedó
 *    sin confirmación; `restarted_at` = cuándo se reinició la instancia (una sola vez por
 *    incidente); `alerted_at` = cuándo se avisó (estado visible «Sin recepción»). Al volver a
 *    recibir se cierra (las tres columnas a NULL) y, si se había avisado, se avisa la recuperación.
 *
 * La escribe solo el sistema (webhook y trabajo `whatsapp-reception-watch`); la LEE todo el
 * equipo (el asesor ve el estado de la línea, no las acciones). RLS en 0353.
 */
export const whatsappReception = pgTable(
  'whatsapp_reception',
  {
    channelId: uuid('channel_id')
      .primaryKey()
      .references(() => whatsappChannels.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    lastInboundEventAt: timestamp('last_inbound_event_at', { withTimezone: true }),
    since: timestamp('since', { withTimezone: true }),
    restartedAt: timestamp('restarted_at', { withTimezone: true }),
    alertedAt: timestamp('alerted_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_whatsapp_reception_tenant').on(t.tenantId),
    check(
      'whatsapp_reception_incident_check',
      sql`(since IS NULL) = (restarted_at IS NULL) AND (alerted_at IS NULL OR since IS NOT NULL)`,
    ),
  ],
)
