import { randomBytes, randomUUID } from 'node:crypto'
import type { User, UserInviteInput, UserInviteResult } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { user, users } from '../../db/schema'
import { inviteExistingAccountEmail } from '../../integrations/email/templates'
import { auditSystem } from '../../lib/audit'
import { AppError } from '../../lib/errors'
import type { Scope } from '../../lib/scope'

/*
 * SEC-35: invitar un correo que ya tiene cuenta en
 * OTRA inmobiliaria no debe revelar que existe. Antes respondía 409 USER_ALREADY_EXISTS, así que
 * cualquier admin podía comprobar si un correo era cliente de la plataforma.
 */

/**
 * Dentro de la transacción de la invitación: si el correo ya está en el equipo del que invita,
 * 409 (ese admin ya lo ve en su lista). Si es de otra cuenta, registra el intento en la
 * auditoría de PLATAFORMA (tenant nulo: en la del tenant, el admin vería la diferencia) y
 * devuelve al dueño para avisarle. Sin cuenta, `null` (invitación normal).
 */
export async function existingAccountOf(
  tx: Tx,
  scope: Scope,
  input: Pick<UserInviteInput, 'email' | 'role'>,
): Promise<{ id: string; name: string } | null> {
  const tenantId = scope.auth.tenant.id
  const [found] = await tx
    .select({ id: user.id, name: user.name, tenantId: users.tenantId })
    .from(user)
    .leftJoin(users, eq(users.id, user.id))
    .where(eq(user.email, input.email))
    .limit(1)
  if (!found) return null
  if (found.tenantId === tenantId)
    throw new AppError(409, 'USER_ALREADY_EXISTS', 'Ya existe un usuario con ese correo')
  await auditSystem(tx, {
    tenantId: null,
    actorUserId: scope.auth.userId,
    actorType: 'user',
    action: 'user.invite_existing_account',
    entity: 'user',
    entityId: found.id,
    diff: { invitingTenantId: tenantId, role: input.role },
    ip: scope.clientIp,
  })
  return { id: found.id, name: found.name }
}

/**
 * Respuesta con la misma forma que una invitación nueva (usuario "invitado" con id aleatorio;
 * sin SMTP, un enlace con el mismo formato que no sirve). El dueño del correo recibe un aviso,
 * nunca un enlace para crear contraseña. No se crea nada.
 */
export async function existingAccountInvite(
  deps: Pick<AppDeps, 'env' | 'email'>,
  scope: Scope,
  input: UserInviteInput,
  phone: string | null,
  owner: { name: string },
): Promise<UserInviteResult> {
  const base = deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')
  const result = await deps.email.send({
    to: input.email,
    ...inviteExistingAccountEmail({
      name: owner.name,
      tenantName: scope.auth.tenant.name,
      loginUrl: `${base}/login`,
    }),
  })
  const now = new Date().toISOString()
  const fake: User = {
    id: randomUUID(),
    tenantId: scope.auth.tenant.id,
    email: input.email,
    fullName: input.fullName,
    avatarUrl: null,
    avatarSourceUrl: null,
    avatarCrop: null,
    phone,
    role: input.role,
    isActive: true,
    status: 'invited',
    createdAt: now,
    updatedAt: now,
  }
  const token = randomBytes(24).toString('base64url')
  return {
    user: fake,
    emailSent: result.sent,
    inviteUrl: result.sent
      ? null
      : `${base}/reset-password?token=${encodeURIComponent(token)}&invite=1`,
  }
}
