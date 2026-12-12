import { leadPropertyViews } from '../../schema'
import type { SeedCtx } from '../context'
import { seedDemoAppointments } from './appointments'
import { baseProperties } from './catalog'
import { seedDemoConversations } from './conversations'
import { planDemoEscalations, seedDemoEscalations } from './escalations'
import { insertDemoLeads, planDemoLeads } from './leads'
import { createRng } from './rng'

export { withDemoCatalog } from './catalog'

/**
 * Datos de demostración a escala de una inmobiliaria real (solo con `demo: true`): ~100 leads
 * repartidos en 12 semanas con embudo realista, conversaciones con mensajes, citas pasadas y
 * futuras, escalaciones, y (vía `withDemoCatalog`) 3 propietarios y 6 propiedades más.
 * Determinista (ids con `seedId`, azar sembrado por inmobiliaria) e idempotente
 * (`ON CONFLICT DO NOTHING`).
 */
export async function seedDemoActivity(
  ctx: SeedCtx,
  refs: { agentId: string; adminId: string; ownerIds: string[]; propertyIds: string[] },
) {
  const plan = planDemoLeads(ctx, refs)
  await insertDemoLeads(ctx, plan, refs.propertyIds)
  const { escalatedLeads } = planDemoEscalations(ctx, plan)
  const convIds = await seedDemoConversations(ctx, plan, refs, escalatedLeads)
  await seedDemoAppointments(ctx, plan, refs)
  await seedDemoEscalations(ctx, plan, { ...refs, convIds })

  // Las propiedades extra también tienen interesados (los leads se reparten solo entre las base).
  const r = createRng(`${ctx.t.key}:extra-views`)
  const rows: (typeof leadPropertyViews.$inferInsert)[] = []
  for (let pi = baseProperties(ctx.t).length; pi < ctx.t.properties.length; pi++) {
    const propertyId = refs.propertyIds[pi]
    if (!propertyId) continue
    for (let n = 0; n < 4; n++) {
      const lead = r.pick(plan.slice(-40))
      rows.push({
        id: ctx.id(`demo:xview:${pi}:${lead.index}`),
        tenantId: ctx.tenantId,
        leadId: lead.id,
        propertyId,
        source: 'manual',
        viewedAt: new Date(Math.min(ctx.base, lead.createdAt.getTime() + 2 * 3_600_000)),
      })
    }
  }
  if (rows.length > 0) await ctx.tx.insert(leadPropertyViews).values(rows).onConflictDoNothing()
}
