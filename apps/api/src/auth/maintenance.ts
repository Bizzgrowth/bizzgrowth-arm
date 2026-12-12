import { sql } from 'drizzle-orm'
import type { Env } from '../config/env'
import type { Db } from '../db/client'
import { withSystem } from '../db/tenant'

/**
 * Mantenimiento diario de datos de autenticación (job `cleanup`):
 *  - Eventos de acceso más viejos que AUTH_EVENT_RETENTION_DAYS (ISO 27001 A.8.15: retención
 *    definida; los registros no se modifican, solo se borran al vencer).
 *  - Contadores de intentos sin bloqueo vigente y sin fallos en 24 h.
 *  - Verificaciones (tokens de restablecer, retos 2FA, dispositivos de confianza) vencidas.
 *  - Cubetas del limitador compartido (`rate_limit_buckets`) que ya estarían llenas
 *    (respaldo: cada réplica también las limpia cada 5 min).
 */
export async function purgeAuthData(
  adminDb: Db,
  env: Pick<Env, 'AUTH_EVENT_RETENTION_DAYS'>,
): Promise<{ events: number; throttle: number; verifications: number; rateLimits: number }> {
  return withSystem(adminDb, async (tx) => {
    const events = await tx.execute(
      sql`delete from auth.auth_event where created_at < now() - make_interval(days => ${env.AUTH_EVENT_RETENTION_DAYS})`,
    )
    const throttle = await tx.execute(
      sql`delete from auth.login_throttle where last_failure_at < now() - interval '24 hours' and (locked_until is null or locked_until < now())`,
    )
    const verifications = await tx.execute(
      sql`delete from auth.verification where expires_at < now() - interval '1 day'`,
    )
    const rateLimits = await tx.execute(
      sql`delete from public.rate_limit_buckets where full_at < clock_timestamp()`,
    )
    return {
      rateLimits: rateLimits.count ?? 0,
      events: events.count ?? 0,
      throttle: throttle.count ?? 0,
      verifications: verifications.count ?? 0,
    }
  })
}
