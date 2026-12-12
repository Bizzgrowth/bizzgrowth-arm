import {
  DEFAULT_TIMEZONE,
  type MfaPolicy,
  mfaPolicySchema,
  publicContactOf,
  type TenantPlan,
  type UserRole,
} from '@inmobiliaria/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from '../db/client'
import { platformAdmins, tenants, users } from '../db/schema'
import { withSystem } from '../db/tenant'
import { hasCurrentPanelAcceptance } from './legal-acceptance'

/** Perfil de negocio + tenant de un usuario de Better Auth (lectura de sistema). */
export interface Profile {
  userId: string
  email: string
  fullName: string
  phone: string | null
  avatarUrl: string | null
  role: UserRole
  isActive: boolean
  /** Superadministrador de la plataforma (`platform_admins` vigente). */
  platformAdmin: boolean
  /**
   * le falta la aceptación VIGENTE de términos y autorización de datos de su cuenta
   * (`panel_account` con la versión actual del texto y de los términos).
   */
  legalAcceptanceRequired: boolean
  tenant: {
    id: string
    name: string
    slug: string
    logoUrl: string | null
    plan: TenantPlan
    /** `settings.timezone` (IANA) o America/Bogota. */
    timezone: string
    /** `settings.mfa_required_for` (2FA obligatoria por inmobiliaria) o `none`. */
    mfaPolicy: MfaPolicy
    /** La plataforma la suspendió: el panel muestra un aviso. */
    suspended: boolean
    /** Sin número de contacto público válido: no sale en el portal; el panel avisa. */
    contactMissing: boolean
  }
}

function mfaPolicyOf(settings: unknown): MfaPolicy {
  const parsed = mfaPolicySchema.safeParse(
    (settings as { mfa_required_for?: unknown } | null)?.mfa_required_for,
  )
  return parsed.success ? parsed.data : 'none'
}

function timezoneOf(settings: unknown): string {
  const tz = (settings as { timezone?: unknown } | null)?.timezone
  if (typeof tz !== 'string' || !tz) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return tz
  } catch {
    return DEFAULT_TIMEZONE
  }
}

/**
 * Lee el perfil con el pool de sistema: se usa ANTES de conocer el tenant (sesión, login).
 * Solo filtra por `users.id` = id del usuario autenticado por Better Auth.
 */
export async function loadProfile(adminDb: Db, userId: string): Promise<Profile | null> {
  const [row] = await withSystem(
    adminDb,
    (tx) =>
      tx
        .select({
          userId: users.id,
          email: users.email,
          fullName: users.fullName,
          phone: users.phone,
          avatarUrl: users.avatarUrl,
          role: users.role,
          isActive: users.isActive,
          tenantId: tenants.id,
          tenantName: tenants.name,
          tenantSlug: tenants.slug,
          tenantLogo: tenants.logoUrl,
          tenantPlan: tenants.plan,
          tenantSettings: tenants.settings,
          tenantStatus: tenants.status,
          tenantPublicSettings: tenants.publicSettings,
          platformAdmin: platformAdmins.userId,
          legalAccepted: hasCurrentPanelAcceptance(users.id, users.tenantId),
        })
        .from(users)
        .innerJoin(tenants, eq(tenants.id, users.tenantId))
        .leftJoin(
          platformAdmins,
          and(eq(platformAdmins.userId, users.id), isNull(platformAdmins.revokedAt)),
        )
        .where(eq(users.id, userId))
        .limit(1),
    { readOnly: true },
  )
  if (!row) return null
  return {
    userId: row.userId,
    email: row.email,
    fullName: row.fullName,
    phone: row.phone,
    avatarUrl: row.avatarUrl,
    role: row.role as UserRole,
    isActive: row.isActive,
    platformAdmin: row.platformAdmin !== null,
    legalAcceptanceRequired: row.legalAccepted !== true,
    tenant: {
      id: row.tenantId,
      name: row.tenantName,
      slug: row.tenantSlug,
      logoUrl: row.tenantLogo,
      plan: row.tenantPlan as TenantPlan,
      timezone: timezoneOf(row.tenantSettings),
      mfaPolicy: mfaPolicyOf(row.tenantSettings),
      suspended: row.tenantStatus === 'suspended',
      contactMissing:
        publicContactOf(row.tenantPublicSettings as Record<string, unknown> | null) === null,
    },
  }
}
