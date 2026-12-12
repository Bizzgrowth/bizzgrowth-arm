/*
 * Datos EXTRA del stack E2E (solo esta base efímera), además del seed de desarrollo:
 *   - "Plataforma E2E" con `superadmin@plataforma-e2e.test`, SUPERADMINISTRADOR de la consola
 *     (`/plataforma`), concedido con la misma función que la CLI (`plataforma:admin`). La 2FA
 *     obligatoria la activa la prueba por la API (ver tests/support/platform.ts).
 *   - "Nueva Inmobiliaria E2E" (`nueva-inmobiliaria-e2e`): inmobiliaria recién aprobada, igual
 *     que la deja la aprobación de una solicitud en la consola (que exige su número de contacto
 *     público). Publica al instante. La plataforma queda SIN
 *     número (aviso del panel, dashboard.spec).
 * Y 2 citas pasadas sin resultado en Caribe Hogar (`appointments-seed.ts`).
 * Los dos admins nacen con los términos de su cuenta aceptados, como los del seed: si no,
 * el panel los detiene en «Aceptar términos» y las pruebas no llegan a su pantalla.
 * Se ejecuta con tsx desde apps/api (mismas dependencias que el seed). Idempotente.
 */
import { and, eq, not } from 'drizzle-orm'
import { hasCurrentPanelAcceptance } from '../../api/src/auth/legal-acceptance'
import { createDb, createSqlClient } from '../../api/src/db/client'
import { RegistrationError, registerTenantWithAdmin } from '../../api/src/db/ops/register-tenant'
import { user, users } from '../../api/src/db/schema'
import { withSystem } from '../../api/src/db/tenant'
import { hashPassword } from '../../api/src/lib/password'
import { recordConsent } from '../../api/src/modules/consents/record'
import { grantPlatformAdmin } from '../../api/src/modules/platform/admins'
import { seedPastOpenAppointments } from './appointments-seed'
import { E2E_EXTRA } from './extra-users'

async function main() {
  const adminUrl = process.env.DATABASE_ADMIN_URL
  const ownerUrl = process.env.DATABASE_OWNER_URL
  if (!adminUrl || !ownerUrl) throw new Error('Faltan DATABASE_ADMIN_URL / DATABASE_OWNER_URL')
  const handle = createDb(adminUrl, { max: 1 })
  const owner = createSqlClient(ownerUrl, { max: 1 })
  try {
    const passwordHash = await hashPassword(E2E_EXTRA.password)
    for (const t of [E2E_EXTRA.platform, E2E_EXTRA.newTenant]) {
      try {
        await registerTenantWithAdmin(handle.db, {
          tenant: {
            name: t.name,
            slug: t.slug,
            plan: 'esencial',
            ...('whatsapp' in t ? { publicSettings: { whatsapp_contact: t.whatsapp } } : {}),
          },
          admin: { email: t.email, fullName: t.fullName, passwordHash },
          whatsappChannel: { provider: 'evolution', name: 'WhatsApp principal' },
        })
      } catch (err) {
        if (!(err instanceof RegistrationError && err.code === 'slug_taken')) throw err
      }
      await withSystem(handle.db, async (tx) => {
        await tx.update(user).set({ emailVerified: true }).where(eq(user.email, t.email))
        const pending = await tx
          .select({ id: users.id, tenantId: users.tenantId })
          .from(users)
          .where(
            and(eq(users.email, t.email), not(hasCurrentPanelAcceptance(users.id, users.tenantId))),
          )
        for (const u of pending) {
          await recordConsent(tx, {
            tenantId: u.tenantId,
            subjectType: 'user',
            subjectId: u.id,
            purpose: 'panel_account',
            channel: 'web',
            ip: '203.0.113.30',
          })
        }
      })
    }
    const granted = await grantPlatformAdmin(owner, E2E_EXTRA.platform.email, 'e2e:stack')
    if (!granted.ok) throw new Error(`no se pudo conceder superadmin: ${granted.reason}`)
    console.log(`[e2e] superadministrador ${E2E_EXTRA.platform.email} (${granted.status})`)
    await seedPastOpenAppointments(handle.db)
  } finally {
    await owner.end({ timeout: 5 })
    await handle.close()
  }
}

main().catch((err: unknown) => {
  console.error(`[e2e] platform-seed: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
