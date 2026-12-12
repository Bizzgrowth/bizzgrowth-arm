import {
  type MessageRole,
  type TenantSettings,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import {
  conversationContext,
  conversations,
  leadMerges,
  leads,
  type MessageDeliveryStatus,
  messages,
  monitorProcessLogs,
  tenants,
} from '../../db/schema'
import type { TenantContext } from '../../db/tenant'
import { parseSenderKey, type WhatsappIdentity } from '../../integrations/whatsapp/identity'
import { noteStep } from '../../lib/step-trace'
import { publishEvent } from '../../realtime/hub'
import { afterLeadCreated, lockMonthLeadUsage, nextLeadOverPlan } from '../billing/lead-quota'
import { promoteContact } from '../leads/contact'
import { findWhatsappLead } from '../leads/whatsapp-identity'
import { upsertWhatsappLead } from './whatsapp-lead'

/*
 * Acceso a datos compartido por el pipeline de WhatsApp, el bot-gateway y los jobs.
 * Las operaciones de negocio corren con `withTenant` (rol de sistema 'agent', sin usuario):
 * RLS sigue aplicando. Las tablas de sistema (dedup, pending, monitor) usan `withSystem`.
 */

export const botCtx = (tenantId: string): TenantContext => ({
  tenantId,
  userId: null,
  role: 'agent',
  // lo que cambia el pipeline o la pasarela lo hizo el Empleado IA (trigger de citas).
  actor: 'assistant',
})

export type LeadRow = typeof leads.$inferSelect
export type ConversationRow = typeof conversations.$inferSelect
export type MessageRow = typeof messages.$inferSelect

export interface TenantInfo {
  id: string
  name: string
  slug: string
  botPrompt: string | null
  settings: TenantSettings
  /** Ajustes sin esquema (mensaje de contingencia…). */
  rawSettings: Record<string, unknown>
}

export async function tenantInfo(tx: Tx, tenantId: string): Promise<TenantInfo | null> {
  const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId))
  if (!t) return null
  const raw = (t.settings ?? {}) as Record<string, unknown>
  const parsed = tenantSettingsSchema.safeParse(raw)
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    botPrompt: t.botPrompt,
    settings: parsed.success ? parsed.data : tenantSettingsSchema.parse({}),
    rawSettings: raw,
  }
}

/**
 * Identidad de un remitente. WhatsApp: teléfono, LID o BSUID (; `phone` acepta también la
 * clave del remitente de `identity.ts`, p. ej. `…@lid`). Instagram/Messenger: IGSID/PSID.
 */
export type LeadIdentity =
  | { channel: 'whatsapp'; phone: string }
  | { channel: 'whatsapp'; identity: WhatsappIdentity }
  | { channel: 'instagram' | 'messenger'; userId: string }

/**
 * Lead de una identidad, siguiendo las FUSIONES (`lead_merges`): si ese teléfono, LID,
 * BSUID o IGSID/PSID era de un lead que se unió a otro, devuelve el lead principal (`viaMerge`).
 * Así un cliente fusionado que vuelve a escribir sigue siendo el mismo lead (misma memoria,
 * citas y escalaciones) y no se crea uno nuevo. Solo lee (la unión la hace `upsertWhatsappLead`).
 */
export async function findLeadByIdentity(
  tx: Tx,
  tenantId: string,
  identity: LeadIdentity,
): Promise<{ lead: LeadRow; viaMerge: boolean } | null> {
  if (identity.channel === 'whatsapp') {
    const id = 'identity' in identity ? identity.identity : parseSenderKey(identity.phone)
    return findWhatsappLead(tx, tenantId, id)
  }
  const [own] = await tx
    .select()
    .from(leads)
    .where(
      and(
        eq(leads.tenantId, tenantId),
        eq(leads.channel, identity.channel),
        eq(leads.channelUserId, identity.userId),
      ),
    )
  if (own) return { lead: own, viaMerge: false }
  const [merged] = await tx
    .select({ lead: leads })
    .from(leadMerges)
    .innerJoin(leads, eq(leads.id, leadMerges.primaryLeadId))
    .where(
      and(
        eq(leadMerges.tenantId, tenantId),
        eq(leadMerges.channel, identity.channel),
        eq(leadMerges.channelUserId, identity.userId),
      ),
    )
    .limit(1)
  return merged ? { lead: merged.lead, viaMerge: true } : null
}

/** Compatibilidad: upsert por la clave del remitente (ver `whatsapp-lead.ts`). */
export async function upsertLeadByPhone(
  tx: Tx,
  tenantId: string,
  phone: string,
  name: string | null,
  opts: { planLimits: boolean } = { planLimits: false },
): Promise<{ lead: LeadRow; isNew: boolean }> {
  return upsertWhatsappLead(tx, tenantId, { identity: parseSenderKey(phone), name }, opts)
}

/** Remitente de Instagram/Messenger (identidad = IGSID/PSID por tenant y canal). */
export interface ChannelContact {
  channel: 'instagram' | 'messenger'
  /** IGSID / PSID. */
  userId: string
  /** Canal (cuenta de Instagram / página) por el que escribió: por él se le responde. */
  channelId: string
  name: string | null
  handle?: string | null
}

/**
 * Upsert del lead de Instagram/Messenger por (tenant, canal, id del remitente). Sin teléfono: lo
 * da el cliente si quiere que lo llamen (update-lead `contact_phone`). NUNCA se fusiona con un
 * lead de WhatsApp aunque compartan teléfono (decisión: el cliente se identifica y el equipo
 * decide; ver INTEGRACIONES.md §15).
 * el cliente escribió → un CONTACTO pasa a lead (`promoted`). Con `asContact` (lo que
 * escribió el equipo desde la app de Instagram/Messenger, `echo.ts`) nunca se promueve y, si no
 * existía, nace CONTACTO (sin contar para el plan ni avisar `lead.created`).
 */
export async function upsertLeadByChannel(
  tx: Tx,
  tenantId: string,
  contact: ChannelContact,
  opts: { planLimits: boolean; asContact?: boolean } = { planLimits: false },
): Promise<{ lead: LeadRow; isNew: boolean; promoted: boolean }> {
  const promote = async (lead: LeadRow) =>
    opts.asContact
      ? { lead, promoted: false }
      : promoteContact(tx, tenantId, lead, { planLimits: opts.planLimits, via: contact.channel })
  const where = and(
    eq(leads.tenantId, tenantId),
    eq(leads.channel, contact.channel),
    eq(leads.channelUserId, contact.userId),
  )
  const found = await findLeadByIdentity(tx, tenantId, {
    channel: contact.channel,
    userId: contact.userId,
  })
  if (found?.viaMerge) {
    // Cliente fusionado: se atiende como el lead principal; su identidad de canal (el
    // alias) guarda por qué cuenta/página se le responde.
    await tx
      .update(leadMerges)
      .set({
        contactChannelId: contact.channelId,
        ...(contact.handle ? { channelHandle: contact.handle } : {}),
      })
      .where(
        and(
          eq(leadMerges.tenantId, tenantId),
          eq(leadMerges.channel, contact.channel),
          eq(leadMerges.channelUserId, contact.userId),
        ),
      )
    const [lead] = await tx
      .update(leads)
      .set({ lastContactAt: new Date() })
      .where(eq(leads.id, found.lead.id))
      .returning()
    return { ...(await promote(lead ?? found.lead)), isNew: false }
  }
  const existing = found?.lead
  if (existing) {
    const [lead] = await tx
      .update(leads)
      .set({
        lastContactAt: new Date(),
        ...(contact.name && !existing.name
          ? { name: contact.name, nameSource: 'profile' as const }
          : {}),
        // el nombre del perfil (el asistente no lo recibe: `leads/name.ts`).
        ...(contact.name && existing.profileName !== contact.name
          ? { profileName: contact.name }
          : {}),
        ...(contact.handle && !existing.channelHandle ? { channelHandle: contact.handle } : {}),
        // Si se reconectó la cuenta en otro canal, se responde por el que recibió el mensaje.
        ...(existing.contactChannelId !== contact.channelId
          ? { contactChannelId: contact.channelId }
          : {}),
      })
      .where(eq(leads.id, existing.id))
      .returning()
    return { ...(await promote(lead ?? existing)), isNew: false }
  }
  const usage = opts.asContact
    ? { current: 0, limit: null, timezone: 'UTC' }
    : await lockMonthLeadUsage(tx, tenantId, opts.planLimits)
  const overPlan = nextLeadOverPlan(usage)
  const [lead] = await tx
    .insert(leads)
    .values({
      tenantId,
      phone: null,
      channel: contact.channel,
      channelUserId: contact.userId,
      channelHandle: contact.handle ?? null,
      contactChannelId: contact.channelId,
      name: contact.name || null,
      nameSource: contact.name ? 'profile' : null,
      profileName: contact.name || null,
      source: contact.channel,
      overPlan,
      ...(opts.asContact ? { leadSince: null } : {}),
    })
    .onConflictDoNothing()
    .returning()
  if (lead && opts.asContact) return { lead, isNew: true, promoted: false }
  if (lead) {
    await publishEvent(tx, tenantId, 'lead.created', {
      id: lead.id,
      phone: lead.phone,
      name: lead.name,
      channel: contact.channel,
    })
    await afterLeadCreated(tx, tenantId, usage, { id: lead.id, source: contact.channel, overPlan })
    return { lead, isNew: true, promoted: false }
  }
  const [again] = await tx.select().from(leads).where(where)
  if (!again) throw new Error('No se pudo crear el lead')
  return { ...(await promote(again)), isNew: false }
}

/** Cómo se muestra el contacto de un lead en avisos al equipo (teléfono, @usuario o canal). */
export function leadContactLabel(
  lead: Pick<LeadRow, 'phone' | 'channel' | 'channelHandle'> | null | undefined,
): string {
  if (!lead) return '-'
  const channel =
    lead.channel === 'instagram' ? 'Instagram' : lead.channel === 'messenger' ? 'Messenger' : null
  if (!channel)
    return (
      lead.phone ??
      (lead.channelHandle ? `WhatsApp ${lead.channelHandle}` : 'número oculto por WhatsApp')
    )
  const who = lead.channelHandle ?? 'sin usuario'
  return lead.phone ? `${channel} ${who} · ${lead.phone}` : `${channel} ${who}`
}

/** Conversación vigente (activa o escalada) del lead; si solo hay una CERRADA se REABRE. */
export async function activeConversation(
  tx: Tx,
  tenantId: string,
  leadId: string,
): Promise<ConversationRow> {
  const [conv] = await tx
    .select()
    .from(conversations)
    .where(
      and(eq(conversations.leadId, leadId), inArray(conversations.status, ['active', 'escalated'])),
    )
    .orderBy(desc(conversations.createdAt))
    .limit(1)
  if (conv) return conv
  const [closed] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.leadId, leadId),
        eq(conversations.status, 'closed'),
        isNull(conversations.deletedAt),
      ),
    )
    .orderBy(sql`${conversations.lastMessageAt} desc nulls last`, desc(conversations.createdAt))
    .limit(1)
  if (closed) {
    const [reopened] = await tx
      .update(conversations)
      .set({ status: 'active', endedAt: null })
      .where(eq(conversations.id, closed.id))
      .returning()
    if (reopened) return reopened
  }
  const [created] = await tx
    .insert(conversations)
    .values({ tenantId, leadId, status: 'active' })
    .returning()
  if (!created) throw new Error('No se pudo crear la conversación')
  return created
}

export interface NewMessage {
  tenantId: string
  conversationId: string
  leadId: string | null // null en un chat de GRUPO
  role: MessageRole
  content: string
  whatsappMessageId?: string | null
  senderUserId?: string | null
  deliveryStatus?: MessageDeliveryStatus | null
  mediaUrl?: string | null
  mediaType?: string | null
  tokensUsed?: number
  /** Escrito por una persona desde la app del proveedor (echo de Instagram/Messenger). */
  humanViaProvider?: boolean
  /** vía (`whatsapp_channels`) por la que entró o salió. */
  channelId?: string | null
  /** columnas del mensaje rico (tipo, multimedia, detalles, cita, reenviado). */
  extra?: Partial<
    Pick<
      typeof messages.$inferInsert,
      'kind' | 'media' | 'details' | 'replyToId' | 'replyToExternalId' | 'forwarded' | 'author'
    >
  >
}

export async function insertMessage(tx: Tx, m: NewMessage): Promise<MessageRow> {
  const [row] = await tx
    .insert(messages)
    .values({
      tenantId: m.tenantId,
      conversationId: m.conversationId,
      role: m.role,
      content: m.content,
      whatsappMessageId: m.whatsappMessageId ?? null,
      senderUserId: m.senderUserId ?? null,
      deliveryStatus: m.deliveryStatus ?? null,
      mediaUrl: m.mediaUrl ?? null,
      mediaType: m.mediaType ?? null,
      tokensUsed: m.tokensUsed ?? 0,
      humanViaProvider: m.humanViaProvider ?? false,
      channelId: m.channelId ?? null,
      ...(m.extra ?? {}),
    })
    .returning()
  if (!row) throw new Error('No se pudo guardar el mensaje')
  await tx
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(eq(conversations.id, m.conversationId))
  await publishEvent(tx, m.tenantId, 'message.created', {
    id: row.id,
    conversationId: m.conversationId,
    leadId: m.leadId,
    role: m.role,
    preview: m.content.slice(0, 200),
    ...(m.leadId ? {} : { group: true }), // grupo (sin lead)
  })
  return row
}

export async function ensureContext(tx: Tx, tenantId: string, conversationId: string) {
  await tx.insert(conversationContext).values({ conversationId, tenantId }).onConflictDoNothing()
  const [ctx] = await tx
    .select()
    .from(conversationContext)
    .where(eq(conversationContext.conversationId, conversationId))
  if (!ctx) throw new Error('Sin contexto de conversación')
  return ctx
}

export async function setBotPaused(
  tx: Tx,
  conv: Pick<ConversationRow, 'id' | 'tenantId' | 'leadId' | 'status'>,
  paused: boolean,
  reason: string | null,
) {
  const [row] = await tx
    .update(conversations)
    .set({
      botPaused: paused,
      botPausedAt: paused ? new Date() : null,
      botPausedReason: paused ? reason : null,
    })
    .where(eq(conversations.id, conv.id))
    .returning()
  if (row) {
    await publishEvent(tx, row.tenantId, 'conversation.updated', {
      id: row.id,
      leadId: row.leadId,
      status: row.status as 'active' | 'escalated' | 'closed',
      botPaused: row.botPaused,
    })
  }
  return row
}

// El destinatario de los avisos al equipo vive en `staff-recipient.ts` (se reexporta aquí).
export { type StaffRecipient, staffRecipient } from './staff-recipient'

// ---------------------------------------------------------------------------
// Traza del pipeline (monitor_process_logs) — nunca interrumpe el flujo
// ---------------------------------------------------------------------------

export interface StepLog {
  tenantId: string | null
  step: string
  status: 'ok' | 'error' | 'skipped' | 'blocked'
  phone?: string | null
  leadId?: string | null
  whatsappMsgId?: string | null
  durationMs?: number | null
  details?: Record<string, unknown>
}

export async function logStep(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  entry: StepLog,
): Promise<void> {
  noteStep(entry.step, entry.status, entry.details ?? {}) // traza del turno del copiloto
  try {
    await deps.data.withSystem((tx) =>
      tx.insert(monitorProcessLogs).values({
        tenantId: entry.tenantId,
        step: entry.step,
        status: entry.status,
        phone: entry.phone ?? null,
        leadId: entry.leadId ?? null,
        whatsappMsgId: entry.whatsappMsgId ?? null,
        durationMs: entry.durationMs ?? null,
        details: entry.details ?? {},
      }),
    )
  } catch (err) {
    deps.logger.warn({ err, step: entry.step }, 'no se pudo registrar el paso del pipeline')
  }
}
