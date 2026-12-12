import {
  ASSISTANT_SCHEMA_VERSION,
  assistantConfigSchema,
  assistantLegacySeedDoc,
  parseAssistantConfig,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import { assistantConfigs, assistantConfigVersions, tenantAutomations, tenants } from '../schema'
import { at, type SeedCtx } from './context'

/**
 * asistente configurable por tenant — v1 `seed` (la configuración anterior, como la deja la
 * migración 0282) y v2 publicada por el administrador ("Visitas de 45 minutos"), con el borrador
 * igual a la v2. Filas de los dos tenants (pruebas de RLS) e historial para el panel.
 */
export async function seedAssistant(ctx: SeedCtx, adminId: string) {
  const { tx, id, tenantId, base } = ctx
  const [t] = await tx
    .select({ botPrompt: tenants.botPrompt, settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
  const [r] = await tx
    .select({ enabled: tenantAutomations.enabled, config: tenantAutomations.config })
    .from(tenantAutomations)
    .where(and(eq(tenantAutomations.tenantId, tenantId), eq(tenantAutomations.type, 'reminders')))
  const greeting = (t?.settings as { bot_greeting?: unknown } | undefined)?.bot_greeting
  const seedDoc = assistantLegacySeedDoc({
    botPrompt: t?.botPrompt ?? null,
    botGreeting: typeof greeting === 'string' ? greeting : null,
    reminders: r
      ? { enabled: r.enabled, config: (r.config ?? {}) as Record<string, unknown> }
      : null,
  })
  const v1Config = parseAssistantConfig(seedDoc).config
  const v2Config = assistantConfigSchema.parse({
    ...v1Config,
    nodes: {
      ...v1Config.nodes,
      scheduling: { ...v1Config.nodes.scheduling, duration_minutes: 45 },
    },
  })
  const v1 = id('assistant:v1')
  const v2 = id('assistant:v2')
  await tx
    .insert(assistantConfigVersions)
    .values([
      {
        id: v1,
        tenantId,
        number: 1,
        schemaVersion: 0,
        config: seedDoc,
        note: 'Configuración inicial (traída de la configuración anterior del Empleado IA)',
        source: 'seed',
        createdAt: at(base, -30),
      },
      {
        id: v2,
        tenantId,
        number: 2,
        schemaVersion: ASSISTANT_SCHEMA_VERSION,
        config: v2Config,
        note: 'Visitas de 45 minutos',
        source: 'publish',
        createdBy: adminId,
        createdAt: at(base, -7),
      },
    ])
    .onConflictDoNothing()
  await tx
    .insert(assistantConfigs)
    .values({
      tenantId,
      publishedVersionId: v2,
      draft: v2Config,
      draftRevision: 0,
      draftBaseVersionId: v2,
      draftUpdatedBy: adminId,
      draftUpdatedAt: at(base, -7),
    })
    .onConflictDoNothing()
}
