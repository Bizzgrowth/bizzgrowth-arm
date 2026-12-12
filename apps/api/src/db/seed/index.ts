import type { UserRole } from '@inmobiliaria/contracts'
import { hashPassword } from '../../lib/password'
import type { Db, Tx } from '../client'
import { spamNumbers, tenants } from '../schema'
import { withSystem } from '../tenant'
import { seedAgenda } from './agenda'
import { seedAiUsage } from './ai-usage'
import { seedAssistant } from './assistant'
import { seedAssistantTraces } from './assistant-traces'
import { seedCatalog } from './catalog'
import { seedVisitSurveys } from './client-automations'
import { seedConsents } from './consents'
import type { SeedCtx } from './context'
import { seedCopilot } from './copilot'
import { seedCrm } from './crm'
import { SEED_PASSWORDS, SEED_TENANTS, type SeedTenant } from './data'
import { seedDataRequests } from './data-rights'
import { seedDemoActivity, withDemoCatalog } from './demo'
import { seedExternalSync } from './external-sync'
import { seedGroups } from './groups'
import { seedId } from './ids'
import { seedImports } from './imports'
import { seedInbox } from './inbox'
import { seedLeadReview } from './lead-review'
import { seedMessageFormats } from './message-formats'
import { seedOperations } from './operations'
import { seedPeople } from './people'
import { seedTeamReports } from './team-reports'

export interface SeedSummary {
  tenants: { slug: string; id: string }[]
}

/**
 * Siembra idempotente: ids deterministas + `ON CONFLICT DO NOTHING` en cada inserción
 * (salvo `properties.images`, que se actualiza para propagar las fotos vigentes).
 * Correrla varias veces deja el mismo estado y no pisa otros cambios hechos a mano.
 * Usa el pool de app_admin (BYPASSRLS) en una sola transacción.
 */
export interface SeedOptions {
  /** Añade datos a escala de una inmobiliaria real (leads en 12 semanas, citas). Ver `demo/`. */
  demo?: boolean
}

export async function seedDatabase(adminDb: Db, options: SeedOptions = {}): Promise<SeedSummary> {
  return withSystem(adminDb, (tx) => seedInto(tx, options))
}

/** Lo mismo que `seedDatabase` dentro de una transacción ya abierta (pruebas con rollback). */
export async function seedInto(tx: Tx, options: SeedOptions = {}): Promise<SeedSummary> {
  const hashes: Record<UserRole, string> = {
    admin: await hashPassword(SEED_PASSWORDS.admin),
    agent: await hashPassword(SEED_PASSWORDS.agent),
    read_only: await hashPassword(SEED_PASSWORDS.read_only),
  }
  const base = Date.now()
  const summary: SeedSummary = { tenants: [] }
  for (const t of SEED_TENANTS) {
    const tenantId = await seedTenant(tx, t, hashes, base, options.demo === true)
    summary.tenants.push({ slug: t.slug, id: tenantId })
  }
  await tx
    .insert(spamNumbers)
    .values({ number: 573009999999, isBlocked: true })
    .onConflictDoNothing()
  return summary
}

async function seedTenant(
  tx: Tx,
  base0: SeedTenant,
  hashes: Record<UserRole, string>,
  base: number,
  demo: boolean,
): Promise<string> {
  // En modo demostración, la inmobiliaria suma propietarios y propiedades (códigos PROP-00016+).
  const t = demo ? withDemoCatalog(base0) : base0
  const id = (key: string) => seedId(`${t.key}:${key}`)
  const tenantId = id('tenant')

  await tx
    .insert(tenants)
    .values({
      id: tenantId,
      name: t.name,
      slug: t.slug,
      plan: 'esencial',
      settings: { bot_enabled: true, timezone: 'America/Bogota', locale: 'es-CO' },
      publicSettings: { whatsapp_contact: t.users[0]?.phone ?? null, city: t.city },
      botPrompt: `Eres el asistente virtual de ${t.name} en ${t.city}. Responde en español, con amabilidad y precisión.`,
    })
    .onConflictDoNothing()
  // Cada paso en el mismo orden de siempre (mismas filas, mismos ids).
  const ctx: SeedCtx = { tx, t, id, tenantId, base }
  const { agentId, adminId, ownerIds, userIds } = await seedPeople(ctx, hashes)
  const propertyIds = await seedCatalog(ctx, { agentId, adminId, ownerIds })
  await seedAgenda(ctx, adminId)
  const { leadIds, leadNames } = await seedCrm(ctx, { agentId, adminId, ownerIds, propertyIds })
  await seedOperations(ctx, { agentId, adminId, ownerIds, propertyIds, leadIds, leadNames })
  if (demo) await seedDemoActivity(ctx, { agentId, adminId, ownerIds, propertyIds })
  await seedLeadReview(ctx, leadIds)
  await seedConsents(ctx, { userIds, leadIds, propertyIds })
  await seedDataRequests(ctx, { adminId, leadIds })
  await seedExternalSync(ctx)
  await seedImports(ctx, adminId)
  await seedAssistant(ctx, adminId)
  await seedAiUsage(ctx)
  await seedInbox(ctx, { adminId, leadIds })
  await seedAssistantTraces(ctx)
  await seedCopilot(ctx, adminId)
  await seedGroups(ctx)
  await seedMessageFormats(ctx)
  await seedTeamReports(ctx, leadIds)
  await seedVisitSurveys(ctx)

  return tenantId
}
