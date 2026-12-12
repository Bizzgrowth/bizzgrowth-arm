import type {
  BlockedContact,
  BlockedQuery,
  BlockInput,
  BlockResult,
  ChannelType,
} from '@inmobiliaria/contracts'
import { and, desc, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { contactBlocks, conversations, leads, users, whatsappNumbers } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { senderKey } from '../../integrations/whatsapp/identity'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { conversationRoute } from '../messaging/conversation-route'
import { resolveChannel } from '../whatsapp/channels'
import * as repo from './repo'
import { filtersOf, publishTaken } from './service'

/*
 * Bloquear / desbloquear un contacto desde la bandeja (CANALES-Y-BANDEJA.md §14.5).
 *  - WhatsApp por QR (Evolution): `updateBlockStatus` en la línea del chat + CRM.
 *  - WhatsApp Cloud API (Meta): `block_users` oficial (solo si escribió en las últimas 24 h; si
 *    Meta lo rechaza queda bloqueado SOLO en el CRM y se explica).
 *  - Instagram / Messenger: sus API no permiten bloquear → solo en el CRM (explicado).
 * En el CRM: fila en `contact_blocks`; el pipeline descarta sus mensajes nuevos (no se guardan,
 * no llegan a la IA; queda la traza del monitor) y nadie puede escribirle hasta desbloquearlo.
 * La llamada al proveedor va FUERA de la transacción (no se retiene la base esperando a WhatsApp).
 */

type Deps = Pick<AppDeps, 'env' | 'cipher' | 'integrations' | 'data' | 'logger'>
type LeadRow = typeof leads.$inferSelect

export function contactIdentity(
  lead: Pick<LeadRow, 'channel' | 'phone' | 'channelUserId' | 'whatsappLid' | 'whatsappBsuid'>,
) {
  // un cliente de WhatsApp puede no tener teléfono (número oculto): se bloquea por su
  // clave de remitente (teléfono, `<lid>@lid` o BSUID), la misma con que llegan sus mensajes.
  const contactId =
    lead.channel === 'whatsapp'
      ? senderKey({ phone: lead.phone, lid: lead.whatsappLid, bsuid: lead.whatsappBsuid })
      : lead.channelUserId
  return contactId ? { channel: lead.channel as ChannelType, contactId } : null
}

export async function findBlock(tx: Tx, tenantId: string, channel: string, contactId: string) {
  const [row] = await tx
    .select()
    .from(contactBlocks)
    .where(
      and(
        eq(contactBlocks.tenantId, tenantId),
        eq(contactBlocks.channel, channel),
        eq(contactBlocks.contactId, contactId),
      ),
    )
    .limit(1)
  return row ?? null
}

const SOCIAL_NOTE =
  'Instagram y Messenger no permiten bloquear por su API: quedó bloqueado en el CRM (sus mensajes no llegan al Empleado IA). Para bloquearlo también en la app, hazlo desde Instagram o Facebook.'

async function loadTarget(scope: Scope, id: string) {
  return scope.db.read(async (tx) => {
    const row = await repo.inboxRow(tx, id, filtersOf(scope))
    if (!row) throw errors.notFound('Conversación')
    const [lead] = await tx.select().from(leads).where(eq(leads.id, row.c.leadId))
    if (!lead) throw errors.notFound('Conversación')
    const identity = contactIdentity(lead)
    if (!identity) throw errors.invalidState('Este contacto no tiene un identificador del canal')
    const route = lead.channel === 'whatsapp' ? await conversationRoute(tx, row.c) : null
    return { conv: row.c, lead, identity, route }
  })
}

/** Aplica el cambio en el proveedor de la línea; nunca lanza (devuelve si quedó aplicado). */
async function syncProvider(
  deps: Deps,
  tenantId: string,
  a: { channelId: string | null; to: string; blocked: boolean },
): Promise<{ synced: boolean; note: string | null }> {
  if (!a.channelId) return { synced: false, note: 'No hay una línea de WhatsApp conectada.' }
  const channel = await resolveChannel(deps, tenantId, {
    channelId: a.channelId,
    channelType: 'whatsapp',
  })
  if (!channel || channel.row.id !== a.channelId || !channel.provider.setBlocked) {
    return { synced: false, note: 'La línea no está conectada: quedó solo en el CRM.' }
  }
  if (channel.row.provider === 'meta' && a.to.startsWith('+lid')) {
    return { synced: false, note: 'WhatsApp ocultó este número: quedó solo en el CRM.' }
  }
  try {
    await channel.provider.setBlocked(a.to, a.blocked)
    return { synced: true, note: null }
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), tenantId }, 'bloqueo no aplicado en el proveedor')
    const meta = channel.row.provider === 'meta'
    return {
      synced: false,
      note: meta
        ? 'WhatsApp (API de Meta) solo deja bloquear a quien escribió en las últimas 24 h: quedó bloqueado en el CRM.'
        : 'WhatsApp no confirmó el cambio: quedó aplicado en el CRM.',
    }
  }
}

export async function blockConversation(
  deps: Deps,
  scope: Scope,
  id: string,
  input: BlockInput,
): Promise<BlockResult> {
  const t = await loadTarget(scope, id)
  const social = t.lead.channel !== 'whatsapp'
  const sync = social
    ? { synced: false, note: SOCIAL_NOTE }
    : await syncProvider(deps, scope.auth.tenant.id, {
        channelId: t.route?.active?.id ?? null,
        to: t.identity.contactId,
        blocked: true,
      })
  await scope.db.run(async (tx) => {
    await tx
      .insert(contactBlocks)
      .values({
        tenantId: scope.auth.tenant.id,
        channel: t.identity.channel,
        contactId: t.identity.contactId,
        leadId: t.lead.id,
        numberId: t.route?.numberId ?? null,
        providerSynced: sync.synced,
        reason: input.reason ?? null,
        blockedBy: scope.auth.userId,
      })
      .onConflictDoUpdate({
        target: [contactBlocks.tenantId, contactBlocks.channel, contactBlocks.contactId],
        set: {
          providerSynced: sync.synced,
          leadId: t.lead.id,
          numberId: t.route?.numberId ?? null,
        },
      })
    await audit(tx, scope, {
      action: 'contact.blocked',
      entity: 'lead',
      entityId: t.lead.id,
      diff: { conversationId: id, channel: t.identity.channel, providerSynced: sync.synced },
    })
    await publishTaken(tx, scope, t.conv)
  })
  return { blocked: true, providerSynced: sync.synced, note: sync.note }
}

async function unblockRow(
  deps: Deps,
  scope: Scope,
  block: typeof contactBlocks.$inferSelect,
): Promise<BlockResult> {
  const tenantId = scope.auth.tenant.id
  let sync: { synced: boolean; note: string | null } = { synced: false, note: null }
  if (block.channel === 'whatsapp' && block.providerSynced && block.numberId) {
    const [n] = await scope.db.read((tx) =>
      tx
        .select({ active: whatsappNumbers.activeChannelId })
        .from(whatsappNumbers)
        .where(eq(whatsappNumbers.id, block.numberId ?? '')),
    )
    sync = await syncProvider(deps, tenantId, {
      channelId: n?.active ?? null,
      to: block.contactId,
      blocked: false,
    })
  }
  await scope.db.run(async (tx) => {
    await tx.delete(contactBlocks).where(eq(contactBlocks.id, block.id))
    await audit(tx, scope, {
      action: 'contact.unblocked',
      entity: 'lead',
      entityId: block.leadId,
      diff: { channel: block.channel, providerSynced: sync.synced },
    })
    if (block.leadId) {
      const [conv] = await tx
        .select()
        .from(conversations)
        .where(eq(conversations.leadId, block.leadId))
        .orderBy(desc(conversations.createdAt))
        .limit(1)
      if (conv) await publishTaken(tx, scope, conv)
    }
  })
  const pending = block.providerSynced && !sync.synced
  return {
    blocked: false,
    providerSynced: sync.synced,
    note: pending ? (sync.note ?? 'Desbloquéalo también desde el celular.') : null,
  }
}

export async function unblockConversation(
  deps: Deps,
  scope: Scope,
  id: string,
): Promise<BlockResult> {
  const t = await loadTarget(scope, id)
  const block = await scope.db.read((tx) =>
    findBlock(tx, scope.auth.tenant.id, t.identity.channel, t.identity.contactId),
  )
  if (!block) return { blocked: false, providerSynced: false, note: null }
  return unblockRow(deps, scope, block)
}

export async function unblockById(deps: Deps, scope: Scope, id: string): Promise<BlockResult> {
  const [block] = await scope.db.read((tx) =>
    tx.select().from(contactBlocks).where(eq(contactBlocks.id, id)).limit(1),
  )
  if (!block) throw errors.notFound('Contacto bloqueado')
  return unblockRow(deps, scope, block)
}

export function listBlocked(scope: Scope, q: BlockedQuery): Promise<{ items: BlockedContact[] }> {
  return scope.db.read(async (tx) => {
    const rows = await tx
      .select({
        b: contactBlocks,
        name: leads.name,
        phone: leads.phone,
        handle: leads.channelHandle,
        by: users.fullName,
      })
      .from(contactBlocks)
      .leftJoin(leads, eq(leads.id, contactBlocks.leadId))
      .leftJoin(users, eq(users.id, contactBlocks.blockedBy))
      .where(q.numberId ? eq(contactBlocks.numberId, q.numberId) : undefined)
      .orderBy(desc(contactBlocks.createdAt))
      .limit(500)
    const convs = new Map<string, string>()
    for (const r of rows) {
      if (!r.b.leadId || convs.has(r.b.leadId)) continue
      const [c] = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.leadId, r.b.leadId))
        .orderBy(desc(conversations.createdAt))
        .limit(1)
      if (c) convs.set(r.b.leadId, c.id)
    }
    return {
      items: rows.map((r) => ({
        id: r.b.id,
        leadId: r.b.leadId,
        conversationId: r.b.leadId ? (convs.get(r.b.leadId) ?? null) : null,
        name: r.name,
        channel: r.b.channel as ChannelType,
        phone: r.b.channel === 'whatsapp' ? (r.phone ?? r.b.contactId) : r.phone,
        channelHandle: r.handle,
        numberId: r.b.numberId,
        providerSynced: r.b.providerSynced,
        reason: r.b.reason,
        blockedAt: r.b.createdAt.toISOString(),
        blockedByName: r.by,
      })),
    }
  })
}
