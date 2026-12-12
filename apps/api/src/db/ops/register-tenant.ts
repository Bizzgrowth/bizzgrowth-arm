import type { AutomationType, TENANT_PLANS, WhatsappProvider } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { Db } from '../client'
import {
  account,
  auditLog,
  tenantAutomations,
  tenants,
  user,
  users,
  whatsappChannels,
  whatsappNumbers,
} from '../schema'
import { withSystem } from '../tenant'
import { PG, pgErrorOf } from './pg-error'

/**
 * Registro atómico de un tenant con su primer administrador (reemplaza la función v1
 * `register_tenant_and_user`, que era SECURITY DEFINER sin validar al llamador).
 * Corre con `app_admin` en UNA transacción: si algo falla no queda nada a medias.
 * La API (F4a) debe llamarla solo desde el flujo de registro (con rate limit/captcha).
 */
export interface RegisterTenantInput {
  tenant: {
    name: string
    slug: string
    settings?: Record<string, unknown>
    publicSettings?: Record<string, unknown>
    plan?: (typeof TENANT_PLANS)[number]
    /** La plataforma publica sus inmuebles en el portal (por defecto true). */
    portalEnabled?: boolean
  }
  /** Automatizaciones iniciales del tenant (misma transacción). */
  automations?: { type: AutomationType; enabled: boolean; config: Record<string, unknown> }[]
  /** Canal de WhatsApp por defecto (desconectado, sin credenciales). */
  whatsappChannel?: { provider: WhatsappProvider; name: string }
  admin: {
    email: string
    fullName: string
    phone?: string | null
    /**
     * Hash argon2id (`hashPassword`). Obligatorio si no se pasa `authUserId`:
     * crea `auth.user` + `auth.account` (proveedor 'credential').
     */
    passwordHash?: string
    /** Usuario de Better Auth ya creado (p. ej. por `signUpEmail`) al que enlazar el perfil. */
    authUserId?: string
    /**
     * Alta por INVITACIÓN (consola de plataforma): crea `auth.user` SIN contraseña ni
     * cuenta de credenciales; el administrador la crea con el enlace de invitación (la
     * plataforma nunca la ve). Excluye `passwordHash`.
     */
    invite?: boolean
  }
  /** Acción de auditoría (por defecto `tenant.registered`) y actor que la hace. */
  audit?: {
    action: string
    actorUserId: string | null
    actorType: 'system' | 'platform'
    diff?: Record<string, unknown>
  }
}

export interface RegisterTenantResult {
  tenantId: string
  userId: string
}

export type RegistrationErrorCode =
  | 'invalid_input'
  | 'slug_taken'
  | 'email_taken'
  | 'auth_user_not_found'
  | 'profile_exists'

export class RegistrationError extends Error {
  constructor(
    public readonly code: RegistrationErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RegistrationError'
  }
}

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validate(input: RegisterTenantInput) {
  const name = input.tenant.name.trim()
  const slug = input.tenant.slug.trim().toLowerCase()
  const email = input.admin.email.trim().toLowerCase()
  const fullName = input.admin.fullName.trim()
  if (name.length < 2 || name.length > 120) {
    throw new RegistrationError('invalid_input', 'Nombre de inmobiliaria inválido')
  }
  if (slug.length < 3 || slug.length > 63 || !SLUG_RE.test(slug)) {
    throw new RegistrationError('invalid_input', 'Slug inválido (a-z, 0-9 y guiones; 3-63)')
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw new RegistrationError('invalid_input', 'Correo inválido')
  }
  if (fullName.length < 2 || fullName.length > 120) {
    throw new RegistrationError('invalid_input', 'Nombre de usuario inválido')
  }
  if (input.admin.invite) {
    if (input.admin.passwordHash || input.admin.authUserId) {
      throw new RegistrationError(
        'invalid_input',
        'La invitación no lleva contraseña ni authUserId',
      )
    }
  } else if (!input.admin.authUserId && !input.admin.passwordHash?.startsWith('$argon2')) {
    throw new RegistrationError('invalid_input', 'Se requiere passwordHash (argon2) o authUserId')
  }
  return { name, slug, email, fullName }
}

export async function registerTenantWithAdmin(
  adminDb: Db,
  input: RegisterTenantInput,
): Promise<RegisterTenantResult> {
  const v = validate(input)
  try {
    return await withSystem(adminDb, async (tx) => {
      const [slugTaken] = await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.slug, v.slug))
      if (slugTaken) throw new RegistrationError('slug_taken', 'El slug ya está en uso')

      let userId: string
      if (input.admin.authUserId) {
        const [authUser] = await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, input.admin.authUserId))
        if (!authUser) {
          throw new RegistrationError('auth_user_not_found', 'Usuario de autenticación no existe')
        }
        const [profile] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, authUser.id))
        if (profile) throw new RegistrationError('profile_exists', 'El usuario ya tiene perfil')
        userId = authUser.id
      } else {
        const [emailTaken] = await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.email, v.email))
        if (emailTaken) throw new RegistrationError('email_taken', 'El correo ya está registrado')
        const [created] = await tx
          .insert(user)
          .values({ name: v.fullName, email: v.email, emailVerified: false })
          .returning({ id: user.id })
        if (!created) throw new Error('No se pudo crear el usuario')
        userId = created.id
        // Invitación: sin cuenta de credenciales (Better Auth la crea al fijar la contraseña).
        if (!input.admin.invite) {
          await tx.insert(account).values({
            userId,
            accountId: userId,
            providerId: 'credential',
            password: input.admin.passwordHash ?? null,
          })
        }
      }

      const [tenant] = await tx
        .insert(tenants)
        .values({
          name: v.name,
          slug: v.slug,
          settings: input.tenant.settings ?? {},
          publicSettings: input.tenant.publicSettings ?? {},
          plan: input.tenant.plan ?? 'esencial',
          portalEnabled: input.tenant.portalEnabled ?? true,
        })
        .returning({ id: tenants.id })
      if (!tenant) throw new Error('No se pudo crear el tenant')

      await tx.insert(users).values({
        id: userId,
        tenantId: tenant.id,
        email: v.email,
        fullName: v.fullName,
        phone: input.admin.phone ?? null,
        role: 'admin',
      })

      if (input.automations?.length) {
        await tx.insert(tenantAutomations).values(
          input.automations.map((a) => ({
            tenantId: tenant.id,
            type: a.type,
            enabled: a.enabled,
            config: a.config,
          })),
        )
      }
      if (input.whatsappChannel) {
        // el canal es la VÍA de una bandeja (número aún sin identificar, predeterminado).
        const [number] = await tx
          .insert(whatsappNumbers)
          .values({ tenantId: tenant.id, name: input.whatsappChannel.name, isDefault: true })
          .returning({ id: whatsappNumbers.id })
        if (!number) throw new Error('No se pudo crear el número de WhatsApp')
        const [route] = await tx
          .insert(whatsappChannels)
          .values({
            tenantId: tenant.id,
            numberId: number.id,
            provider: input.whatsappChannel.provider,
            name: input.whatsappChannel.name,
            status: 'disconnected',
          })
          .returning({ id: whatsappChannels.id })
        if (route) {
          await tx
            .update(whatsappNumbers)
            .set({ activeChannelId: route.id })
            .where(eq(whatsappNumbers.id, number.id))
        }
      }

      await tx.insert(auditLog).values({
        tenantId: tenant.id,
        actorUserId: input.audit ? input.audit.actorUserId : userId,
        actorType: input.audit?.actorType ?? 'system',
        action: input.audit?.action ?? 'tenant.registered',
        entity: 'tenant',
        entityId: tenant.id,
        diff: { slug: v.slug, adminEmail: v.email, ...input.audit?.diff },
      })

      return { tenantId: tenant.id, userId }
    })
  } catch (err) {
    if (err instanceof RegistrationError) throw err
    // Carrera entre la verificación previa y la inserción: se traduce igual.
    const pg = pgErrorOf(err)
    if (pg?.code === PG.uniqueViolation) {
      if (pg.constraint_name === 'tenants_slug_key') {
        throw new RegistrationError('slug_taken', 'El slug ya está en uso')
      }
      if (
        pg.constraint_name === 'user_email_unique' ||
        pg.constraint_name === 'idx_users_tenant_email'
      ) {
        throw new RegistrationError('email_taken', 'El correo ya está registrado')
      }
    }
    throw err
  }
}
