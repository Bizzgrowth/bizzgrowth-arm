import { randomBytes } from 'node:crypto'
import {
  AVATAR_MAX_BYTES,
  AVATAR_MIME_TYPES,
  checkPlanLimit,
  type Deleted,
  normalizePhone,
  type Paginated,
  type ProfileUpdateInput,
  paginated,
  type User,
  type UserInviteInput,
  type UserInviteResult,
  type UserListQuery,
  type UserRole,
  type UserUpdateInput,
} from '@inmobiliaria/contracts'
import { and, eq, ne } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { session, user, users } from '../../db/schema'
import { invitationEmail } from '../../integrations/email/templates'
import { audit, auditSystem, shallowDiff } from '../../lib/audit'
import {
  type EditableImageForm,
  obsoleteUrls,
  readCrop,
  storeEditableImage,
} from '../../lib/editable-image'
import { AppError, errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { planLimitsEnabled } from '../billing/guard'
import { turnOffForUser } from '../copilot/switch'
import { existingAccountInvite, existingAccountOf } from './invite-existing'
import * as repo from './repo'

type Deps = Pick<AppDeps, 'dbs' | 'data' | 'auth' | 'email' | 'env' | 'storage'>

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'administrador',
  agent: 'agente',
  read_only: 'solo lectura',
}

/** Vigencia del enlace de invitación (crear contraseña). */
export const INVITE_TTL_DAYS = 7

function toUser(r: repo.UserRow, hasPassword: boolean): User {
  return {
    id: r.id,
    tenantId: r.tenantId,
    email: r.email,
    fullName: r.fullName,
    avatarUrl: r.avatarUrl,
    avatarSourceUrl: r.avatarSourceUrl,
    avatarCrop: readCrop(r.avatarCrop),
    phone: r.phone,
    role: r.role as UserRole,
    isActive: r.isActive,
    status: !r.isActive ? 'inactive' : hasPassword ? 'active' : 'invited',
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

const normPhone = (p: string | null | undefined) =>
  p === undefined ? undefined : p === null ? null : (normalizePhone(p) ?? p.trim())

/**
 * Avatar puesto a mano: null, https o un archivo del propio tenant (`/media/<tenantId>/…`).
 * Evita URLs `javascript:`/`data:` o de otros tenants en el perfil.
 */
function assertAvatarUrl(scope: Scope, url: string | null | undefined) {
  if (url === null || url === undefined) return
  if (/^https:\/\/\S+$/i.test(url)) return
  if (url.startsWith(`/media/${scope.auth.tenant.id}/`) && !url.includes('..')) return
  throw errors.validation('URL de avatar no válida', [
    { path: ['avatarUrl'], message: 'Usa una URL https o sube la imagen' },
  ])
}

async function withStatus(deps: Deps, rows: repo.UserRow[]): Promise<User[]> {
  const withPwd = await deps.data.withSystem(
    (tx) =>
      repo.idsWithPassword(
        tx,
        rows.map((r) => r.id),
      ),
    {
      readOnly: true,
    },
  )
  return rows.map((r) => toUser(r, withPwd.has(r.id)))
}

export async function listUsers(
  deps: Deps,
  scope: Scope,
  q: UserListQuery,
): Promise<Paginated<User>> {
  const { rows, total } = await scope.db.read((tx) => repo.list(tx, q))
  return paginated(await withStatus(deps, rows), total, q)
}

export async function getUser(deps: Deps, scope: Scope, id: string): Promise<User> {
  const row = await scope.db.read((tx) => repo.findById(tx, id))
  if (!row) throw errors.notFound('Usuario')
  const [u] = await withStatus(deps, [row])
  if (!u) throw errors.notFound('Usuario')
  return u
}

/** Crea el token de "crear contraseña" (verificación de Better Auth, un solo uso). */
export async function createSetPasswordToken(
  deps: Pick<AppDeps, 'auth'>,
  userId: string,
): Promise<string> {
  const ctx = await deps.auth.$context
  const token = randomBytes(24).toString('base64url')
  await ctx.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
  })
  return token
}

async function sendInvitation(
  deps: Deps,
  scope: Scope,
  target: { id: string; email: string; fullName: string; role: UserRole },
) {
  const token = await createSetPasswordToken(deps, target.id)
  const link = `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}&invite=1`
  const result = await deps.email.send({
    to: target.email,
    ...invitationEmail({
      tenantName: scope.auth.tenant.name,
      inviterName: scope.auth.fullName,
      inviteeName: target.fullName,
      roleLabel: ROLE_LABELS[target.role],
      link,
      expiresDays: INVITE_TTL_DAYS,
    }),
  })
  if (!result.sent)
    scope.log.warn({ userId: target.id, reason: result.reason }, 'invitación no enviada por correo')
  return { sent: result.sent, link }
}

async function assertSeatAvailable(deps: Deps, scope: Scope) {
  if (!planLimitsEnabled(deps.env)) return
  const seats = await scope.db.read((tx) => repo.countSeats(tx))
  const check = checkPlanLimit(scope.auth.tenant.plan, 'users', seats)
  if (!check.allowed) {
    throw errors.planLimit(check.message ?? 'Límite de usuarios alcanzado', {
      resource: 'users',
      current: seats,
      limit: check.limit ?? seats,
    })
  }
}

/**
 * Invitación (corrige S-2/S-3): crea `auth.user` SIN contraseña + perfil en el tenant (una
 * transacción de sistema) y envía el enlace para crear contraseña. Si el correo no está
 * configurado, devuelve `inviteUrl` para que el admin lo comparta.
 */
export async function inviteUser(
  deps: Deps,
  scope: Scope,
  input: UserInviteInput,
): Promise<UserInviteResult> {
  await assertSeatAvailable(deps, scope)
  const tenantId = scope.auth.tenant.id
  const created = await deps.data.withSystem(async (tx) => {
    // SEC-35: 409 solo si el correo ya está en SU equipo; si es de otra cuenta, no se crea nada.
    const owner = await existingAccountOf(tx, scope, input)
    if (owner) return { kind: 'existing' as const, owner }
    const [authUser] = await tx
      .insert(user)
      .values({ name: input.fullName, email: input.email, emailVerified: false })
      .returning({ id: user.id })
    if (!authUser) throw new Error('No se pudo crear el usuario')
    const [profile] = await tx
      .insert(users)
      .values({
        id: authUser.id,
        tenantId,
        email: input.email,
        fullName: input.fullName,
        phone: normPhone(input.phone) ?? null,
        role: input.role,
        isActive: true,
      })
      .returning()
    if (!profile) throw new Error('No se pudo crear el perfil')
    await auditSystem(tx, {
      tenantId,
      actorUserId: scope.auth.userId,
      actorType: 'user',
      action: 'user.invited',
      entity: 'user',
      entityId: profile.id,
      diff: { email: input.email, role: input.role },
      ip: scope.clientIp,
    })
    return { kind: 'created' as const, profile }
  })
  if (created.kind === 'existing') {
    return existingAccountInvite(deps, scope, input, normPhone(input.phone) ?? null, created.owner)
  }
  const { profile } = created
  const mail = await sendInvitation(deps, scope, {
    id: profile.id,
    email: profile.email,
    fullName: profile.fullName,
    role: input.role,
  })
  return {
    user: toUser(profile, false),
    emailSent: mail.sent,
    inviteUrl: mail.sent ? null : mail.link,
  }
}

export async function resendInvite(
  deps: Deps,
  scope: Scope,
  id: string,
): Promise<UserInviteResult> {
  const u = await getUser(deps, scope, id)
  if (u.status !== 'invited') throw errors.invalidState('El usuario ya activó su cuenta')
  const mail = await sendInvitation(deps, scope, u)
  return { user: u, emailSent: mail.sent, inviteUrl: mail.sent ? null : mail.link }
}

/** El cambio deja al tenant sin admins activos → 409 LAST_ADMIN. */
async function assertNotLastAdmin(scope: Scope, target: repo.UserRow) {
  if (target.role !== 'admin' || !target.isActive) return
  const others = await scope.db.read((tx) => repo.countOtherActiveAdmins(tx, target.id))
  if (others === 0) {
    throw new AppError(
      409,
      'LAST_ADMIN',
      'El tenant debe conservar al menos un administrador activo',
    )
  }
}

async function loadTarget(scope: Scope, id: string) {
  const row = await scope.db.read((tx) => repo.findById(tx, id))
  if (!row) throw errors.notFound('Usuario')
  return row
}

/** Edición por un admin (O-3): nombre, teléfono, avatar, rol. */
export async function updateUser(
  deps: Deps,
  scope: Scope,
  id: string,
  input: UserUpdateInput,
): Promise<User> {
  assertAvatarUrl(scope, input.avatarUrl)
  const before = await loadTarget(scope, id)
  if (input.role && input.role !== 'admin') await assertNotLastAdmin(scope, before)
  const after = await scope.db.run(async (tx) => {
    const row = await repo.update(tx, id, {
      ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
      ...(input.phone !== undefined ? { phone: normPhone(input.phone) } : {}),
      ...(input.avatarUrl !== undefined
        ? { avatarUrl: input.avatarUrl, avatarSourceUrl: null, avatarCrop: null }
        : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
    })
    if (!row) throw errors.notFound('Usuario')
    await audit(tx, scope, {
      action: 'user.updated',
      entity: 'user',
      entityId: id,
      diff: shallowDiff(before, row, Object.keys(input)),
    })
    return row
  })
  if (input.fullName) await syncAuthName(deps, id, input.fullName)
  // Cambio de rol (elevar o reducir privilegios): sus sesiones se cierran y debe volver a
  // entrar con una sesión nueva (ASVS 7.2.4 / 7.4.x). Si es uno mismo, se conserva la actual.
  if (input.role !== undefined && input.role !== before.role) {
    await deps.data.withSystem((tx) =>
      tx
        .delete(session)
        .where(
          id === scope.auth.userId
            ? and(eq(session.userId, id), ne(session.id, scope.auth.sessionId))
            : eq(session.userId, id),
        ),
    )
  }
  return getUser(deps, scope, after.id)
}

/** El propio usuario edita su perfil (RLS: solo admin/agent pueden escribir). */
export async function updateProfile(
  deps: Deps,
  scope: Scope,
  input: ProfileUpdateInput,
): Promise<User> {
  const id = scope.auth.userId
  assertAvatarUrl(scope, input.avatarUrl)
  await scope.db.run(async (tx) => {
    const row = await repo.update(tx, id, {
      ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
      ...(input.phone !== undefined ? { phone: normPhone(input.phone) } : {}),
      ...(input.avatarUrl !== undefined
        ? { avatarUrl: input.avatarUrl, avatarSourceUrl: null, avatarCrop: null }
        : {}),
    })
    if (!row) throw errors.forbidden()
    await audit(tx, scope, {
      action: 'user.profile_updated',
      entity: 'user',
      entityId: id,
      diff: { fields: Object.keys(input) },
    })
  })
  if (input.fullName) await syncAuthName(deps, id, input.fullName)
  return getUser(deps, scope, id)
}

async function syncAuthName(deps: Deps, id: string, name: string) {
  await deps.data.withSystem((tx) => tx.update(user).set({ name }).where(eq(user.id, id)))
}

export async function setActive(
  deps: Deps,
  scope: Scope,
  id: string,
  active: boolean,
): Promise<User> {
  if (id === scope.auth.userId) {
    throw new AppError(400, 'CANNOT_MODIFY_SELF', 'No puedes desactivarte a ti mismo')
  }
  const target = await loadTarget(scope, id)
  if (target.isActive === active) return getUser(deps, scope, id)
  if (active) await assertSeatAvailable(deps, scope)
  else await assertNotLastAdmin(scope, target)
  await scope.db.run(async (tx) => {
    await repo.update(tx, id, { isActive: active })
    // su persona del copiloto se apaga sola (modules/copilot/switch.ts).
    if (!active) await turnOffForUser(tx, scope, id, 'usuario desactivado')
    await audit(tx, scope, {
      action: active ? 'user.activated' : 'user.deactivated',
      entity: 'user',
      entityId: id,
    })
  })
  // Desactivar cierra todas sus sesiones al instante.
  if (!active) await deps.data.withSystem((tx) => tx.delete(session).where(eq(session.userId, id)))
  return getUser(deps, scope, id)
}

/** Elimina al usuario (auth + perfil, en cascada). No a sí mismo ni al último admin. */
export async function deleteUser(deps: Deps, scope: Scope, id: string): Promise<Deleted> {
  if (id === scope.auth.userId) {
    throw new AppError(400, 'CANNOT_MODIFY_SELF', 'No puedes eliminarte a ti mismo')
  }
  const target = await loadTarget(scope, id)
  await assertNotLastAdmin(scope, target)
  const tenantId = scope.auth.tenant.id
  await deps.data.withSystem(async (tx) => {
    await auditSystem(tx, {
      tenantId,
      actorUserId: scope.auth.userId,
      actorType: 'user',
      action: 'user.deleted',
      entity: 'user',
      entityId: id,
      diff: { email: target.email, role: target.role },
      ip: scope.clientIp,
    })
    // Verificación explícita de tenant (pool de sistema sin RLS).
    const [profile] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
    if (!profile) throw errors.notFound('Usuario')
    // antes del borrado (que suelta el vínculo) se apaga su persona del copiloto.
    await turnOffForUser(tx, scope, id, 'usuario eliminado')
    await tx.delete(user).where(eq(user.id, id))
  })
  return { id, deleted: true }
}

const AVATAR_SOURCE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

/** Borra archivos del propio usuario en `<tenant>/avatars/` (después de confirmar). */
async function removeOwnAvatarFiles(deps: Deps, scope: Scope, urls: string[]) {
  const prefix = `${scope.auth.tenant.id}/avatars/`
  for (const url of urls) {
    const key = deps.storage.keyFromUrl(url)
    if (!key?.startsWith(prefix)) continue
    await deps.storage.delete(key).catch((err: unknown) => {
      scope.log.warn({ err, key }, 'no se pudo borrar un avatar anterior')
    })
  }
}

/**
 * Sube el avatar del propio usuario (jpg/png/webp ≤ 2 MB, firma real). Con el editor llegan
 * también el original (`source`) y el encuadre (`crop`); con solo `crop` se re-encuadra el
 * original guardado. Borra los archivos anteriores que dejen de usarse.
 */
export async function uploadAvatar(
  deps: Deps,
  scope: Scope,
  input: EditableImageForm,
): Promise<User> {
  const tenantId = scope.auth.tenant.id
  const id = scope.auth.userId
  const current = await scope.db.read((tx) => repo.findById(tx, id))
  if (!current) throw errors.notFound('Usuario')
  const stored = await storeEditableImage(
    deps.storage,
    `${tenantId}/avatars/${id}`,
    input,
    {
      file: { mimes: AVATAR_MIME_TYPES, maxBytes: AVATAR_MAX_BYTES, label: 'La imagen' },
      source: { mimes: AVATAR_SOURCE_MIME_TYPES, label: 'La imagen original' },
    },
    current.avatarSourceUrl,
  )
  let obsolete: string[]
  try {
    obsolete = await scope.db.run(async (tx) => {
      const before = await repo.findById(tx, id)
      if (!before) throw errors.notFound('Usuario')
      const row = await repo.update(tx, id, {
        avatarUrl: stored.url,
        avatarSourceUrl: stored.sourceUrl,
        avatarCrop: stored.crop,
      })
      if (!row) throw errors.forbidden()
      await audit(tx, scope, {
        action: 'user.avatar_updated',
        entity: 'user',
        entityId: id,
        diff: {
          from: before.avatarUrl,
          to: stored.url,
          reframed: !input.source && Boolean(input.crop),
        },
      })
      return obsoleteUrls(
        [before.avatarUrl, before.avatarSourceUrl],
        [stored.url, stored.sourceUrl],
      )
    })
  } catch (err) {
    await Promise.all(stored.uploadedKeys.map((k) => deps.storage.delete(k).catch(() => undefined)))
    throw err
  }
  await removeOwnAvatarFiles(deps, scope, obsolete)
  return getUser(deps, scope, id)
}

/** Quita el avatar del propio usuario y su original. */
export async function deleteAvatar(deps: Deps, scope: Scope): Promise<User> {
  const id = scope.auth.userId
  const obsolete = await scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id)
    if (!before) throw errors.notFound('Usuario')
    const row = await repo.update(tx, id, {
      avatarUrl: null,
      avatarSourceUrl: null,
      avatarCrop: null,
    })
    if (!row) throw errors.forbidden()
    if (before.avatarUrl) {
      await audit(tx, scope, {
        action: 'user.avatar_deleted',
        entity: 'user',
        entityId: id,
        diff: { from: before.avatarUrl },
      })
    }
    return obsoleteUrls([before.avatarUrl, before.avatarSourceUrl], [])
  })
  await removeOwnAvatarFiles(deps, scope, obsolete)
  return getUser(deps, scope, id)
}
