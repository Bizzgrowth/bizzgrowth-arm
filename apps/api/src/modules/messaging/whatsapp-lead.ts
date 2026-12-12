import { eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { leads } from '../../db/schema'
import { hasIdentity, type WhatsappIdentity } from '../../integrations/whatsapp/identity'
import { publishEvent } from '../../realtime/hub'
import { afterLeadCreated, lockMonthLeadUsage, nextLeadOverPlan } from '../billing/lead-quota'
import { promoteContact } from '../leads/contact'
import { systemActor } from '../leads/merge-actor'
import { verifyPatch } from '../leads/review-sql'
import { attachWhatsappIdentity } from '../leads/whatsapp-identity'

type LeadRow = typeof leads.$inferSelect

/** Remitente de WhatsApp tal como lo entregó el proveedor. */
export interface WhatsappContact {
  identity: WhatsappIdentity
  /**
   * Nombre del PERFIL (pushName de Evolution, `profile.name` de Meta). Se guarda en
   * `profile_name` y, si el lead aún no tiene nombre, también en `name` con origen `profile`
   * (el equipo lo sigue viendo igual; el asistente NO lo recibe: `leads/name.ts`). Nunca
   * participa en el reconocimiento ni en la unión de leads.
   */
  name: string | null
  /** Nombre de usuario de WhatsApp (`@usuario`, Meta): solo para mostrar. */
  handle?: string | null
}

const cleanName = (name: string | null) => (name && name !== 'Cliente' ? name : null)

/**
 * Lead del remitente de WhatsApp: lo reconoce por teléfono, LID o BSUID (propio o por alias de
 * una fusión), une los leads que resulten ser el mismo cliente y completa lo que falte
 * (`leads/whatsapp-identity.ts`). Si es nuevo, lo crea con lo que se sepa: el teléfono queda
 * NULL si WhatsApp lo ocultó. El nombre y el @usuario solo se completan.
 * el cliente escribió → si era un CONTACTO (el equipo le escribió primero), pasa a lead
 * aquí (`promoted`: el asistente sigue apagado en su chat, lo decide quien llama).
 */
export async function upsertWhatsappLead(
  tx: Tx,
  tenantId: string,
  contact: WhatsappContact,
  /** Límites de plan (`PLAN_LIMITS_ENABLED`); apagados nunca se marca `over_plan`. */
  opts: { planLimits: boolean } = { planLimits: false },
): Promise<{ lead: LeadRow; isNew: boolean; mergedLeadIds: string[]; promoted: boolean }> {
  const id = contact.identity
  if (!hasIdentity(id)) throw new Error('Remitente de WhatsApp sin identidad')
  const name = cleanName(contact.name)
  const found = await attachWhatsappIdentity(tx, systemActor(tenantId), id)
  if (found) {
    const existing = found.lead
    const [lead] = await tx
      .update(leads)
      .set({
        lastContactAt: new Date(),
        ...(name && !existing.name ? { name, nameSource: 'profile' as const } : {}),
        ...(name && existing.profileName !== name ? { profileName: name } : {}),
        ...(contact.handle && !existing.channelHandle ? { channelHandle: contact.handle } : {}),
        // el cliente escribió por WhatsApp → "Me interesa" verificado.
        ...verifyPatch(existing, 'whatsapp_reply'),
      })
      .where(eq(leads.id, existing.id))
      .returning()
    const promo = await promoteContact(tx, tenantId, lead ?? existing, {
      planLimits: opts.planLimits,
      via: 'whatsapp',
    })
    return {
      lead: promo.lead,
      isNew: false,
      mergedLeadIds: found.mergedLeadIds,
      promoted: promo.promoted,
    }
  }
  // El bot NUNCA se bloquea por el límite mensual del plan; si ya se alcanzó, el lead
  // queda marcado `over_plan`, cuenta en el uso y se avisa al administrador (billing/lead-quota).
  const usage = await lockMonthLeadUsage(tx, tenantId, opts.planLimits)
  const overPlan = nextLeadOverPlan(usage)
  const [lead] = await tx
    .insert(leads)
    .values({
      tenantId,
      phone: id.phone,
      whatsappLid: id.lid,
      whatsappBsuid: id.bsuid,
      channelHandle: contact.handle ?? null,
      name,
      nameSource: name ? 'profile' : null,
      profileName: name,
      source: 'whatsapp',
      overPlan,
    })
    .onConflictDoNothing()
    .returning()
  if (lead) {
    await publishEvent(tx, tenantId, 'lead.created', {
      id: lead.id,
      phone: lead.phone,
      name: lead.name,
    })
    await afterLeadCreated(tx, tenantId, usage, { id: lead.id, source: 'whatsapp', overPlan })
    return { lead, isNew: true, mergedLeadIds: [], promoted: false }
  }
  // Carrera: otro proceso lo creó entre la búsqueda y el insert.
  const again = await attachWhatsappIdentity(tx, systemActor(tenantId), id)
  if (!again) throw new Error('No se pudo crear el lead')
  const promo = await promoteContact(tx, tenantId, again.lead, {
    planLimits: opts.planLimits,
    via: 'whatsapp',
  })
  return {
    lead: promo.lead,
    isNew: false,
    mergedLeadIds: again.mergedLeadIds,
    promoted: promo.promoted,
  }
}

/**
 * CONTACTO de WhatsApp al que el equipo le escribió primero (desde el celular de la línea,
 * `echo.ts`): `lead_since` NULL, sin nombre (el del perfil de un `fromMe` es el del negocio), sin
 * contar para el plan ni avisar `lead.created` (eso pasa cuando responda, `promoteContact`). Si
 * otro proceso lo creó a la vez, devuelve ese.
 */
export async function insertWhatsappContact(
  tx: Tx,
  tenantId: string,
  identity: WhatsappIdentity,
): Promise<{ lead: LeadRow; created: boolean }> {
  if (!hasIdentity(identity)) throw new Error('Destinatario de WhatsApp sin identidad')
  const [lead] = await tx
    .insert(leads)
    .values({
      tenantId,
      phone: identity.phone,
      whatsappLid: identity.lid,
      whatsappBsuid: identity.bsuid,
      source: 'advisor',
      leadSince: null,
    })
    .onConflictDoNothing()
    .returning()
  if (lead) return { lead, created: true }
  const again = await attachWhatsappIdentity(tx, systemActor(tenantId), identity)
  if (!again) throw new Error('No se pudo registrar el contacto')
  return { lead: again.lead, created: false }
}
