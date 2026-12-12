import { randomBytes } from 'node:crypto'
import {
  AUTOMATION_TYPES,
  DEFAULT_AUTOMATIONS,
  publicSettingsSchema,
  slugify,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import { eq, like, or } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { registerTenantWithAdmin } from '../../db/ops/register-tenant'
import { tenants, user } from '../../db/schema'
import { withSystem } from '../../db/tenant'
import { hashPassword } from '../../lib/password'

/**
 * Alta de la PRIMERA inmobiliaria y su administrador desde la terminal (instalación nueva, sin
 * registro público ni correo configurado). Crea la inmobiliaria con la misma configuración
 * inicial que el registro normal, su administrador con una contraseña temporal aleatoria y el
 * correo ya verificado (quien corre el comando responde por él). El rol de superadministrador
 * lo concede después `grantPlatformAdmin` con el rol dueño.
 */
export interface FirstAdminInput {
  email: string
  fullName: string
  tenantName: string
}

export interface FirstAdminResult {
  tenantId: string
  userId: string
  slug: string
  /** Contraseña temporal: se muestra una sola vez y se cambia al entrar. */
  password: string
}

async function freeSlug(db: Db, name: string): Promise<string> {
  const base = slugify(name) || 'inmobiliaria'
  const taken = new Set(
    await withSystem(
      db,
      async (tx) =>
        (
          await tx
            .select({ slug: tenants.slug })
            .from(tenants)
            .where(or(eq(tenants.slug, base), like(tenants.slug, `${base}-%`)))
        ).map((r) => r.slug),
      { readOnly: true },
    ),
  )
  if (!taken.has(base)) return base
  for (let i = 2; i <= 50; i++) {
    const candidate = `${base}-${i}`.slice(0, 63)
    if (!taken.has(candidate)) return candidate
  }
  return `${base.slice(0, 54)}-${randomBytes(4).toString('hex')}`
}

export async function createFirstAdmin(
  adminDb: Db,
  input: FirstAdminInput,
): Promise<FirstAdminResult> {
  const email = input.email.trim().toLowerCase()
  const password = randomBytes(18).toString('base64url')
  const slug = await freeSlug(adminDb, input.tenantName)
  const created = await registerTenantWithAdmin(adminDb, {
    tenant: {
      name: input.tenantName.trim(),
      slug,
      settings: tenantSettingsSchema.parse({}),
      publicSettings: publicSettingsSchema.parse({}),
      plan: 'esencial',
    },
    admin: { email, fullName: input.fullName.trim(), passwordHash: await hashPassword(password) },
    automations: AUTOMATION_TYPES.map((type) => ({
      type,
      enabled: DEFAULT_AUTOMATIONS[type].enabled,
      config: DEFAULT_AUTOMATIONS[type].config as Record<string, unknown>,
    })),
    whatsappChannel: { provider: 'evolution', name: 'WhatsApp principal' },
  })
  await withSystem(adminDb, (tx) =>
    tx.update(user).set({ emailVerified: true }).where(eq(user.id, created.userId)),
  )
  return { ...created, slug, password }
}
