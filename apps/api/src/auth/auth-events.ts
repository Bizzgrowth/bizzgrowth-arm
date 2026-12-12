import type { AuthEvent, AuthEventType } from '@inmobiliaria/contracts'
import { desc, eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { authEvent } from '../db/schema'
import { withSystem } from '../db/tenant'
import type { Logger } from '../lib/logger'
import { clipUserAgent, parseDevice } from './device'

/**
 * Registro de eventos de acceso (`auth.auth_event`, ISO 27001 A.8.15 / ASVS V16.3):
 * quién (usuario o correo escrito), qué, resultado, cuándo, IP y user-agent.
 * NUNCA contraseñas, códigos 2FA, tokens ni cookies. Un fallo al registrar no rompe el flujo
 * de autenticación (se informa en el log).
 */
export interface AuthEventInput {
  type: AuthEventType
  success: boolean
  userId?: string | null
  tenantId?: string | null
  email?: string | null
  ip?: string | null
  userAgent?: string | null
  /** Motivo interno (no se muestra al usuario). */
  reason?: string | null
}

export async function recordAuthEvent(
  adminDb: Db,
  log: Logger,
  input: AuthEventInput,
): Promise<void> {
  try {
    await withSystem(adminDb, (tx) =>
      tx.insert(authEvent).values({
        type: input.type,
        success: input.success,
        userId: input.userId ?? null,
        tenantId: input.tenantId ?? null,
        email: input.email ? input.email.slice(0, 320) : null,
        ipAddress: input.ip ?? null,
        userAgent: clipUserAgent(input.userAgent),
        reason: input.reason ?? null,
      }),
    )
  } catch (err) {
    log.error({ err, type: input.type }, 'no se pudo registrar el evento de acceso')
  }
  // Línea de log estructurada (sin datos secretos) para el monitoreo (A.8.16).
  log.info(
    {
      authEvent: input.type,
      success: input.success,
      userId: input.userId ?? undefined,
      ip: input.ip ?? undefined,
      reason: input.reason ?? undefined,
    },
    'evento de acceso',
  )
}

/** Últimos eventos de un usuario (su propia actividad de seguridad). */
export async function listUserEvents(
  adminDb: Db,
  userId: string,
  limit = 30,
): Promise<AuthEvent[]> {
  const rows = await withSystem(
    adminDb,
    (tx) =>
      tx
        .select()
        .from(authEvent)
        .where(eq(authEvent.userId, userId))
        .orderBy(desc(authEvent.createdAt))
        .limit(limit),
    { readOnly: true },
  )
  return rows.map((r) => ({
    id: r.id,
    type: r.type as AuthEventType,
    success: r.success,
    createdAt: r.createdAt.toISOString(),
    ipAddress: r.ipAddress,
    device: parseDevice(r.userAgent),
  }))
}
