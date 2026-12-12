import type { MessageReaction } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { conversations, leads, messageRevisions, messages } from '../../db/schema'
import type { MessageUpdate } from '../../integrations/whatsapp'
import { publishEvent } from '../../realtime/hub'
import { participantKeyOfJid } from '../inbox-groups/author'
import { systemActor } from '../leads/merge-actor'
import { attachWhatsappIdentity } from '../leads/whatsapp-identity'
import { readMedia, readReactions } from '../messaging/rich-message'
import { botCtx } from '../messaging/store'
import { markPreviewRemoved } from './preview'

/*
 * Cambios que llegan del proveedor sobre mensajes ya guardados: entrega y lectura (✓ ✓✓
 * azul, con su hora para «Info del mensaje»), edición, borrado y reacciones. Se buscan por su id
 * en el proveedor DENTRO del tenant de la vía (nunca otro tenant). Idempotentes: el mismo evento
 * dos veces no duplica nada ni retrocede un estado.
 *
 * (trazabilidad): un borrado NO quita el contenido (queda con su etiqueta) y cada edición o
 * borrado guarda la versión anterior en `message_revisions`. Quién lo hizo sale del mensaje
 * mismo, no del `fromMe` del evento (Baileys lo da desde la perspectiva de quien lo borra): un
 * mensaje del cliente solo lo puede editar o borrar el cliente; uno del equipo, alguien con el
 * celular de la línea (`phone`) o el CRM, que marca `pending_action` antes de llamar al proveedor
 * para que su eco no se registre dos veces.
 */

type Deps = Pick<AppDeps, 'data' | 'logger'>
type MessageRow = typeof messages.$inferSelect

const RANK: Record<string, number> = { pending: 0, failed: 0, sent: 1, delivered: 2, read: 3 }

async function findByProviderId(tx: Tx, tenantId: string, id: string) {
  const [row] = await tx
    .select()
    .from(messages)
    .where(and(eq(messages.tenantId, tenantId), eq(messages.whatsappMessageId, id)))
    .limit(1)
    .for('update')
  return row ?? null
}

const changed = (tx: Tx, row: MessageRow, change: 'status' | 'edited' | 'deleted' | 'reaction') =>
  publishEvent(tx, row.tenantId, 'message.updated', {
    id: row.id,
    conversationId: row.conversationId,
    change,
  })

/** Siguiente estado de entrega (nunca retrocede; `failed` solo antes de entregarse). */
export function nextDelivery(current: string | null, incoming: string): string | null {
  if (incoming === 'failed')
    return !current || RANK[current] === undefined || RANK[current] < 2 ? 'failed' : null
  const now = RANK[current ?? 'pending'] ?? 0
  const next = RANK[incoming] ?? 0
  return next > now || current === 'failed' ? incoming : null
}

export function nextReactions(
  list: MessageReaction[],
  by: 'customer' | 'team',
  userId: string | null,
  emoji: string | null,
  at: Date,
  /** en un GRUPO, el participante que reaccionó (clave opaca y su nombre de WhatsApp). */
  who?: { participant: string; name: string | null },
): MessageReaction[] {
  // Una reacción por autor (cliente, o cada persona del equipo; desde el celular = equipo sin id;
  // en un grupo, cada participante).
  const participant = who?.participant ?? null
  const rest = list.filter(
    (r) => !(r.by === by && r.userId === userId && (r.participant ?? null) === participant),
  )
  const mine = who ? { participant: who.participant, name: who.name } : {}
  return emoji ? [...rest, { emoji, by, userId, at: at.toISOString(), ...mine }] : rest
}

/** El CRM está haciendo esta misma acción (su eco llega por el webhook): la registra el CRM. */
const PENDING_MS = 2 * 60_000
function crmInFlight(row: MessageRow, kind: 'edit' | 'delete', now: Date): boolean {
  return (
    row.pendingAction === kind &&
    !!row.pendingActionAt &&
    now.getTime() - row.pendingActionAt.getTime() < PENDING_MS
  )
}

/** Horas de «Info del mensaje» al avanzar el estado (leído implica entregado). */
function deliveryTimes(row: MessageRow, next: string, now: Date) {
  return {
    ...(next === 'sent' && !row.sentAt ? { sentAt: now } : {}),
    ...((next === 'delivered' || next === 'read') && !row.deliveredAt ? { deliveredAt: now } : {}),
    ...(next === 'read' && !row.readAt ? { readAt: now } : {}),
  }
}

/**
 * la confirmación de un mensaje que el equipo envió a un NÚMERO llegó firmada con el LID
 * del dispositivo que lo recibió. WhatsApp prueba así que ese LID es ese número: se guarda en el
 * contacto (y si la respuesta ya había creado un lead solo con el LID, se unen en un solo chat).
 * Si el contacto ya tiene OTRO LID no se toca (no se adivina).
 */
async function learnLidFromAck(tx: Tx, tenantId: string, row: MessageRow, lid: string) {
  const [lead] = await tx
    .select({ phone: leads.phone, lid: leads.whatsappLid, channel: leads.channel })
    .from(conversations)
    .innerJoin(leads, eq(leads.id, conversations.leadId))
    .where(and(eq(conversations.id, row.conversationId), eq(conversations.tenantId, tenantId)))
    .limit(1)
  if (!lead?.phone || lead.channel !== 'whatsapp' || lead.lid === lid || lead.lid) return
  await attachWhatsappIdentity(tx, systemActor(tenantId), { phone: lead.phone, lid, bsuid: null })
}

async function applyOne(tx: Tx, tenantId: string, u: MessageUpdate, now: Date): Promise<boolean> {
  const row = await findByProviderId(tx, tenantId, u.id)
  if (!row) return false
  if (u.kind === 'status') {
    if (u.lid && row.role !== 'user') await learnLidFromAck(tx, tenantId, row, u.lid)
    const next = nextDelivery(row.deliveryStatus, u.status)
    if (!next || row.role === 'user') return false
    await tx
      .update(messages)
      .set({ deliveryStatus: next, ...deliveryTimes(row, next, now) })
      .where(eq(messages.id, row.id))
    await changed(tx, row, 'status')
    return true
  }
  if (u.kind === 'reaction') {
    const by = u.fromMe ? 'team' : 'customer'
    // mensaje de un grupo (tiene autor): cada participante reacciona aparte.
    const who =
      row.author && !u.fromMe && u.participant
        ? {
            participant: participantKeyOfJid(u.participant),
            name: u.participantName?.slice(0, 80) ?? null,
          }
        : undefined
    const reactions = nextReactions(readReactions(row.reactions), by, null, u.emoji, now, who)
    await tx.update(messages).set({ reactions }).where(eq(messages.id, row.id))
    await changed(tx, row, 'reaction')
    return true
  }
  const customer = row.role === 'user'
  const actor = customer ? 'customer' : 'team'
  const via = customer ? 'customer' : 'phone'
  if (crmInFlight(row, u.kind, now)) return false
  if (u.kind === 'edit') {
    if (row.deletedAt || row.content === u.text) return false
    await tx.insert(messageRevisions).values({
      tenantId,
      messageId: row.id,
      action: 'edit',
      actor,
      content: row.content,
      via,
    })
    const media = readMedia(row)
    await tx
      .update(messages)
      .set({
        content: u.text,
        editedAt: now,
        ...(row.media && media ? { media: { ...media, caption: u.text } } : {}),
      })
      .where(eq(messages.id, row.id))
    await changed(tx, row, 'edited')
    return true
  }
  if (row.deletedAt) return false
  await tx.insert(messageRevisions).values({
    tenantId,
    messageId: row.id,
    action: 'delete',
    actor,
    content: row.content,
    via,
  })
  await tx
    .update(messages)
    .set({ deletedAt: now, deletedBy: actor, deletedVia: via })
    .where(eq(messages.id, row.id))
  await markPreviewRemoved(tx, row)
  await changed(tx, row, 'deleted')
  return true
}

/** Aplica las actualizaciones de un webhook (tenant de la vía que lo recibió). */
export async function applyMessageUpdates(
  deps: Deps,
  tenantId: string,
  updates: readonly MessageUpdate[],
  now = new Date(),
): Promise<number> {
  let applied = 0
  for (const u of updates.slice(0, 200)) {
    try {
      const ok = await deps.data.withTenant(botCtx(tenantId), (tx) =>
        applyOne(tx, tenantId, u, now),
      )
      if (ok) applied++
    } catch (err) {
      deps.logger.warn({ err, tenantId, kind: u.kind }, 'no se pudo aplicar el cambio del mensaje')
    }
  }
  return applied
}
