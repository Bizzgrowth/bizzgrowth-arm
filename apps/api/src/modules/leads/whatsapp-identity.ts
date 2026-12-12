import { and, asc, eq, ne, or, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { leadMerges, leads } from '../../db/schema'
import type { WhatsappIdentity } from '../../integrations/whatsapp/identity'
import { type MergeActor, withMergeRights } from './merge-actor'
import { type MergeOutcome, mergeLeadRows } from './merge-core'
import { foldWhatsappConversations } from './whatsapp-conversations'

/*
 * reconocer SIEMPRE a un cliente de WhatsApp, escriba con su número visible, con el número
 * oculto (LID de Evolution) o con nombre de usuario (BSUID de Meta). Modelo:
 *  - `leads.phone` (E.164, NULL si aún no se conoce), `leads.whatsapp_lid`, `leads.whatsapp_bsuid`:
 *    cada uno único por inmobiliaria; un lead de WhatsApp tiene al menos uno (CHECK de 0335).
 *  - `lead_merges` guarda las identidades de los leads fusionados (alias → principal).
 * Reglas:
 *  1. Un mensaje se atribuye al lead que tenga CUALQUIERA de sus identificadores (propio o alias).
 *  2. Si los identificadores del mensaje apuntan a dos leads distintos (p. ej. el LID es de un
 *     lead sin número y el teléfono, de uno del portal), es el MISMO cliente: se fusionan con el
 *     mecanismo de `lead_merges` (sin pérdida, auditado `lead.merged` con `reason:
 *     whatsapp_identity`). Queda de principal el que ya tenía el TELÉFONO (el más antiguo si
 *     empatan): es la identidad que comparten el portal, las citas y los propietarios.
 *  3. Lo que el lead no tenía se completa (el número cuando aparece, el LID/BSUID nuevo).
 * Instagram/Messenger no entran aquí (`channel_user_id`, IGSID/PSID): nunca se fusionan solos con
 * WhatsApp (INTEGRACIONES.md §17).
 */

type LeadRow = typeof leads.$inferSelect

const leadConds = (id: WhatsappIdentity): SQL[] =>
  [
    id.phone ? and(eq(leads.channel, 'whatsapp'), eq(leads.phone, id.phone)) : undefined,
    id.lid ? eq(leads.whatsappLid, id.lid) : undefined,
    id.bsuid ? eq(leads.whatsappBsuid, id.bsuid) : undefined,
  ].filter((c): c is SQL => Boolean(c))

const aliasConds = (id: WhatsappIdentity): SQL[] =>
  [
    id.phone ? and(eq(leadMerges.channel, 'whatsapp'), eq(leadMerges.phone, id.phone)) : undefined,
    id.lid ? eq(leadMerges.whatsappLid, id.lid) : undefined,
    id.bsuid ? eq(leadMerges.whatsappBsuid, id.bsuid) : undefined,
  ].filter((c): c is SQL => Boolean(c))

/** Principal entre varios leads del mismo cliente: el que tiene teléfono; si empatan, el más antiguo. */
export function primaryOf<T extends Pick<LeadRow, 'phone' | 'createdAt'>>(
  rows: T[],
): T | undefined {
  return [...rows].sort(
    (a, b) =>
      Number(Boolean(b.phone)) - Number(Boolean(a.phone)) ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  )[0]
}

/** Leads PROPIOS (no alias) con alguno de los identificadores; `lock` = `FOR UPDATE`. */
export async function whatsappLeadsOf(
  tx: Tx,
  tenantId: string,
  id: WhatsappIdentity,
  lock = false,
): Promise<LeadRow[]> {
  const conds = leadConds(id)
  if (!conds.length) return []
  const q = tx
    .select()
    .from(leads)
    .where(and(eq(leads.tenantId, tenantId), or(...conds)))
    .orderBy(asc(leads.createdAt))
  return lock ? q.for('update') : q
}

/** Lead principal de un alias (cliente fusionado) con alguno de los identificadores. */
export async function whatsappAliasLead(
  tx: Tx,
  tenantId: string,
  id: WhatsappIdentity,
): Promise<LeadRow | null> {
  const conds = aliasConds(id)
  if (!conds.length) return null
  const [row] = await tx
    .select({ lead: leads })
    .from(leadMerges)
    .innerJoin(leads, eq(leads.id, leadMerges.primaryLeadId))
    .where(and(eq(leadMerges.tenantId, tenantId), or(...conds)))
    .orderBy(asc(leadMerges.createdAt))
    .limit(1)
  return row?.lead ?? null
}

/** Lectura (sin unir nada): el lead del cliente, propio o por alias. */
export async function findWhatsappLead(
  tx: Tx,
  tenantId: string,
  id: WhatsappIdentity,
): Promise<{ lead: LeadRow; viaMerge: boolean } | null> {
  const own = primaryOf(await whatsappLeadsOf(tx, tenantId, id))
  if (own) return { lead: own, viaMerge: false }
  const alias = await whatsappAliasLead(tx, tenantId, id)
  return alias ? { lead: alias, viaMerge: true } : null
}

/** Lo que falta en el lead y trae la identidad (sin pisar lo que ya tiene). */
export function missingIdentity(lead: LeadRow, id: WhatsappIdentity): Partial<LeadRow> {
  if (lead.channel !== 'whatsapp') return {}
  return {
    ...(id.phone && !lead.phone ? { phone: id.phone } : {}),
    ...(id.lid && !lead.whatsappLid ? { whatsappLid: id.lid } : {}),
    ...(id.bsuid && !lead.whatsappBsuid ? { whatsappBsuid: id.bsuid } : {}),
  }
}

/**
 * Atribuye una identidad a UN lead: fusiona los que la compartan (regla 2) y le completa lo que
 * falte (regla 3). Devuelve null si ningún lead (ni alias) la tiene. Corre en la transacción del
 * llamador (RLS del tenant).
 */
export async function attachWhatsappIdentity(
  tx: Tx,
  actor: MergeActor,
  id: WhatsappIdentity,
): Promise<{ lead: LeadRow; mergedLeadIds: string[] } | null> {
  const tenantId = actor.tenantId
  const own = await whatsappLeadsOf(tx, tenantId, id, true)
  const first = primaryOf(own) ?? (await whatsappAliasLead(tx, tenantId, id))
  if (!first) return null
  let primary: LeadRow = first
  const mergedLeadIds: string[] = []
  for (const other of own) {
    if (other.id === primary.id) continue
    const keep: LeadRow = primary
    const out: MergeOutcome = await withMergeRights(tx, () =>
      mergeLeadRows(tx, actor, keep, other, 'whatsapp_identity'),
    )
    primary = out.lead
    mergedLeadIds.push(other.id)
  }
  // un cliente, un chat (los dos chats vigentes de la misma persona se juntan).
  if (mergedLeadIds.length) {
    const keepId = primary.id
    await withMergeRights(tx, () => foldWhatsappConversations(tx, tenantId, keepId))
  }
  const patch = missingIdentity(primary, id)
  if (Object.keys(patch).length) {
    const [row] = await tx.update(leads).set(patch).where(eq(leads.id, primary.id)).returning()
    if (row) primary = row
  }
  return { lead: primary, mergedLeadIds }
}

/**
 * El número de un cliente que lo tenía oculto apareció por otra vía: lo dio en el chat al
 * asistente o un asesor lo escribió en el panel. Si ya era de otro lead de WhatsApp (p. ej. uno
 * del portal, propio o por alias), ese otro se UNE A ESTE: aquí el principal es el lead que se
 * está atendiendo (el turno del asistente y la ficha del asesor siguen apuntando a él), que
 * recibe el número, el historial y los datos del otro sin pérdida. Si no, solo se le guarda.
 * Solo para leads de WhatsApp SIN teléfono: cambiar un número real es una edición normal.
 */
export async function linkHiddenWhatsappNumber(
  tx: Tx,
  actor: MergeActor,
  leadId: string,
  phone: string,
): Promise<{ lead: LeadRow; mergedLeadId: string | null } | null> {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for('update')
  if (lead?.channel !== 'whatsapp' || lead.phone) return null
  const [owner] = await tx
    .select()
    .from(leads)
    .where(
      and(
        eq(leads.tenantId, actor.tenantId),
        eq(leads.channel, 'whatsapp'),
        eq(leads.phone, phone),
        ne(leads.id, lead.id),
      ),
    )
    .for('update')
  const other =
    owner ?? (await whatsappAliasLead(tx, actor.tenantId, { phone, lid: null, bsuid: null }))
  if (other && other.id !== lead.id) {
    const [locked] = await tx.select().from(leads).where(eq(leads.id, other.id)).for('update')
    if (locked) {
      const out = await withMergeRights(tx, () =>
        mergeLeadRows(tx, actor, lead, locked, 'whatsapp_identity'),
      )
      await withMergeRights(tx, () => foldWhatsappConversations(tx, actor.tenantId, lead.id))
      // Si el número era solo un alias del otro, ahora es alias de este: se le pone igual.
      const fixed = out.lead.phone
        ? out.lead
        : ((await tx.update(leads).set({ phone }).where(eq(leads.id, lead.id)).returning())[0] ??
          out.lead)
      return { lead: fixed, mergedLeadId: locked.id }
    }
  }
  const [row] = await tx.update(leads).set({ phone }).where(eq(leads.id, lead.id)).returning()
  return row ? { lead: row, mergedLeadId: null } : null
}
