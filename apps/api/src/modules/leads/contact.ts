import type { LeadSource } from '@inmobiliaria/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { leads } from '../../db/schema'
import { audit, auditSystem } from '../../lib/audit'
import type { Scope } from '../../lib/scope'
import { publishEvent } from '../../realtime/hub'
import { afterLeadCreated, lockMonthLeadUsage, nextLeadOverPlan } from '../billing/lead-quota'

/*
 * CONTACTO vs LEAD (regla del usuario: «el lead se crea si la persona responde; si no
 * escribe o no responde, no debería crearse el lead… si uno le escribe desde el CRM con "agregar
 * nuevo chat", el chat se crea, pero no se agrega como lead»).
 *
 * Una sola fila en `leads` (las conversaciones, citas, consentimientos y alias cuelgan de ella):
 * `lead_since` NULL = CONTACTO. Nace así cuando el equipo escribe primero (chat nuevo de la
 * Bandeja, `inbox/new-chat.ts`, o desde el celular de la línea, `messaging/echo.ts`). Tiene chat
 * en la Bandeja, pero NO aparece ni cuenta como lead (listado, tablero, embudo, dashboard,
 * reportes, uso del plan, plataforma: `isLead` / `IS_LEAD_SQL` de `review-sql.ts`). Se PROMUEVE aquí cuando la persona
 * escribe o responde por cualquier canal (o llena el formulario del portal, o el equipo lo
 * registra a mano o por importación): `lead_since = created_at = now()` — el lead "se crea" en
 * ese momento, así las métricas por fecha de alta (mes del plan, semana, leads nuevos) lo cuentan
 * cuando de verdad nació — y recién ahí cuenta para el plan (`over_plan`, aviso de cuota), emite
 * `lead.created` (webhooks y tiempo real) y deja la auditoría `lead.created`.
 * El asistente NO se enciende al promover: el chat sigue como lo dejó el equipo (`human_started`).
 */

type LeadRow = typeof leads.$inferSelect

/** Por qué pasó a lead (queda en la auditoría). */
export type PromotionVia = 'whatsapp' | 'instagram' | 'messenger' | 'manual' | 'import'

export interface PromoteOptions {
  /** Límites de plan (`PLAN_LIMITS_ENABLED`); apagados nunca se marca `over_plan`. */
  planLimits: boolean
  via: PromotionVia
  /** Quien lo registró a mano (panel o API key); sin él la auditoría es de sistema. */
  scope?: Scope
}

/**
 * Promueve un contacto a lead (no hace nada si ya lo era). Dentro de la transacción del mensaje
 * o del alta; con el candado mensual del plan (`lockMonthLeadUsage`) como cualquier alta.
 */
export async function promoteContact(
  tx: Tx,
  tenantId: string,
  lead: LeadRow,
  opts: PromoteOptions,
): Promise<{ lead: LeadRow; promoted: boolean }> {
  if (lead.leadSince) return { lead, promoted: false }
  const usage = await lockMonthLeadUsage(tx, tenantId, opts.planLimits)
  const overPlan = nextLeadOverPlan(usage)
  const now = new Date()
  const [row] = await tx
    .update(leads)
    .set({ leadSince: now, createdAt: now, overPlan })
    .where(and(eq(leads.id, lead.id), isNull(leads.leadSince)))
    .returning()
  if (!row) {
    // Carrera: otro mensaje del mismo cliente ya lo promovió.
    const [current] = await tx.select().from(leads).where(eq(leads.id, lead.id))
    return { lead: current ?? lead, promoted: false }
  }
  const source = row.source as LeadSource
  const entry = {
    action: 'lead.created',
    entity: 'lead',
    entityId: row.id,
    diff: { from: 'contact', via: opts.via, source, phone: row.phone, name: row.name },
  }
  if (opts.scope) await audit(tx, opts.scope, entry)
  else await auditSystem(tx, { ...entry, tenantId })
  await publishEvent(tx, tenantId, 'lead.created', {
    id: row.id,
    phone: row.phone,
    name: row.name,
    ...(row.channel !== 'whatsapp' ? { channel: row.channel as 'instagram' | 'messenger' } : {}),
  })
  await afterLeadCreated(tx, tenantId, usage, { id: row.id, source, overPlan })
  return { lead: row, promoted: true }
}
