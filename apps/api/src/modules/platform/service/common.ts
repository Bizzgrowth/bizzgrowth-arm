import { isIP } from 'node:net'
import type { PlatformInvitation } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../../context'
import type { Tx } from '../../../db/client'
import { invitationEmail } from '../../../integrations/email/templates'
import { auditSystem } from '../../../lib/audit'
import type { Logger } from '../../../lib/logger'
import type { DecisionActor } from '../../moderation/queue'
import { createSetPasswordToken, INVITE_TTL_DAYS } from '../../users/service'
import type { PlatformActor } from '../middleware'

export type Deps = Pick<AppDeps, 'data' | 'dbs' | 'auth' | 'email' | 'env'>

/** Lo que el servicio necesita de la petición de plataforma. */
export interface PlatformScope {
  actor: PlatformActor
  clientIp: string
  log: Logger
}

export const iso = (d: Date) => d.toISOString()
export const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null)

/** Auditoría de una acción de plataforma (`actor_type = 'platform'`, tenant afectado o null). */
export async function auditPlatform(
  tx: Tx,
  scope: PlatformScope,
  entry: {
    tenantId: string | null
    action: string
    entity: string
    entityId: string
    diff?: Record<string, unknown>
  },
) {
  await auditSystem(tx, {
    tenantId: entry.tenantId,
    actorUserId: scope.actor.userId,
    actorType: 'platform',
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    diff: { ...entry.diff, platformRole: scope.actor.role },
    ip: isIP(scope.clientIp) ? scope.clientIp : null,
  })
}

/** Quién decide en la cola de moderación y cómo se audita (actor `platform`). */
export function decisionActor(scope: PlatformScope): DecisionActor {
  return {
    userId: scope.actor.userId,
    audit: (tx, entry) => auditPlatform(tx, scope, entry),
  }
}

/** Envía (o reenvía) la invitación de "crear contraseña" al administrador de la inmobiliaria. */
export async function sendAdminInvitation(
  deps: Deps,
  scope: PlatformScope,
  target: { id: string; email: string; fullName: string; tenantName: string },
): Promise<PlatformInvitation> {
  const token = await createSetPasswordToken(deps, target.id)
  const link = `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}&invite=1`
  const result = await deps.email.send({
    to: target.email,
    ...invitationEmail({
      tenantName: target.tenantName,
      inviterName: 'El equipo de Bizzgrowth ARM',
      inviteeName: target.fullName,
      roleLabel: 'administrador',
      link,
      expiresDays: INVITE_TTL_DAYS,
    }),
  })
  if (!result.sent) {
    scope.log.warn(
      { userId: target.id, reason: result.reason },
      'invitación de plataforma no enviada por correo',
    )
  }
  return { email: target.email, emailSent: result.sent, inviteUrl: result.sent ? null : link }
}
