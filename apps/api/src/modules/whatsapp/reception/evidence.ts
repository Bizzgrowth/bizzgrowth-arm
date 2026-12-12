import { sql } from 'drizzle-orm'
import type { AppDeps } from '../../../context'

/*
 * el webhook de Evolution anota que la vía RECIBE (`whatsapp_reception.last_inbound_event_at`)
 * cada vez que llega algo que lo prueba (ver `evolutionReceptionEvidence`). Como mucho una
 * escritura cada 20 s por vía, salvo con un incidente abierto (ahí cuenta cada evento: es la
 * prueba de que volvió). Nunca lanza: anotar la salud no puede frenar la entrada de mensajes.
 */

export async function recordInboundEvidence(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  route: { id: string; tenantId: string },
  at: Date,
): Promise<void> {
  const iso = at.toISOString()
  try {
    await deps.data.withSystem((tx) =>
      tx.execute(sql`
        INSERT INTO public.whatsapp_reception (channel_id, tenant_id, last_inbound_event_at)
        VALUES (${route.id}::uuid, ${route.tenantId}::uuid, ${iso}::timestamptz)
        ON CONFLICT (channel_id) DO UPDATE
           SET last_inbound_event_at = EXCLUDED.last_inbound_event_at
         WHERE whatsapp_reception.since IS NOT NULL
            OR whatsapp_reception.last_inbound_event_at IS NULL
            OR whatsapp_reception.last_inbound_event_at
                 < EXCLUDED.last_inbound_event_at - interval '20 seconds'`),
    )
  } catch (err) {
    deps.logger.warn(
      { err: err instanceof Error ? err.message : String(err), channelId: route.id },
      'no se pudo anotar la recepción de la vía',
    )
  }
}
