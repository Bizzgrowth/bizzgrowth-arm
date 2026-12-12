import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations } from '../../db/schema'
import { publishEvent } from '../../realtime/hub'

type ConversationRow = typeof conversations.$inferSelect

/*
 * Un cliente, UN chat. Cuando dos leads de WhatsApp resultan ser la misma persona (mismo
 * teléfono, LID o BSUID: `whatsapp-identity.ts`) la unión mueve sus conversaciones al lead que
 * queda, pero quedarían dos chats vigentes en la Bandeja (p. ej. el que abrió el asesor por
 * número y el que nació cuando la respuesta llegó solo con el LID). Aquí se juntan en el más
 * antiguo:
 *  - mensajes, escalaciones, sugerencias de cierre, destacados y etiquetas pasan al chat que
 *    queda (las lecturas y el contexto del otro se descartan con él). El consumo de IA
 *    (`ai_usage_turns`) es de solo inserción: conserva el turno y su FK queda en NULL;
 *  - el Empleado IA queda en PAUSA si cualquiera de los dos lo estaba (quien abrió el chat a mano
 *    lo apagó a propósito) y el estado «escalada» se conserva;
 *  - el resumen de último mensaje y última entrada se recalcula de los mensajes;
 *  - la Bandeja se entera: `conversation.updated` del que queda y del que desaparece.
 * Corre en la transacción del llamador (RLS del tenant, con permisos de unión).
 */
export async function foldWhatsappConversations(
  tx: Tx,
  tenantId: string,
  leadId: string,
): Promise<string[]> {
  const vigentes = await tx
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.tenantId, tenantId),
        eq(conversations.leadId, leadId),
        isNull(conversations.deletedAt),
        inArray(conversations.status, ['active', 'escalated']),
      ),
    )
    .orderBy(asc(conversations.createdAt))
    .for('update')
  const [keep, ...rest] = vigentes
  if (!keep || rest.length === 0) return []
  const ids = rest.map((c) => c.id)
  const list = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

  await tx.execute(sql`update public.messages set conversation_id = ${keep.id}
    where tenant_id = ${tenantId} and conversation_id in (${list})`)
  await tx.execute(sql`update public.escalations set conversation_id = ${keep.id}
    where tenant_id = ${tenantId} and conversation_id in (${list})`)
  await tx.execute(sql`update public.lead_close_suggestions set conversation_id = ${keep.id}
    where tenant_id = ${tenantId} and conversation_id in (${list})`)
  // Destacados: son personales (RLS por usuario); la función de 0351 los mueve todos.
  await tx.execute(sql`select public.move_message_stars(array[${list}]::uuid[], ${keep.id}::uuid)`)
  await tx.execute(sql`insert into public.conversation_labels (conversation_id, label_id, tenant_id)
    select ${keep.id}::uuid, label_id, tenant_id from public.conversation_labels
    where tenant_id = ${tenantId} and conversation_id in (${list})
    on conflict do nothing`)

  const paused = vigentes.find((c) => c.botPaused)
  const escalated = vigentes.some((c) => c.status === 'escalated')
  await tx.execute(sql`delete from public.conversations
    where tenant_id = ${tenantId} and id in (${list})`)
  const [kept] = await tx
    .update(conversations)
    .set({
      status: escalated ? 'escalated' : keep.status,
      ...(paused && !keep.botPaused
        ? {
            botPaused: true,
            botPausedAt: paused.botPausedAt,
            botPausedReason: paused.botPausedReason,
          }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(conversations.id, keep.id))
    .returning()
  await recomputeSummary(tx, keep.id)

  const final: ConversationRow = kept ?? keep
  for (const gone of rest) {
    await publishEvent(tx, tenantId, 'conversation.updated', {
      id: gone.id,
      leadId,
      status: 'closed',
      botPaused: true,
      takenBy: null,
      lastMessageAt: null,
    })
  }
  const [fresh] = await tx.select().from(conversations).where(eq(conversations.id, keep.id))
  await publishEvent(tx, tenantId, 'conversation.updated', {
    id: keep.id,
    leadId,
    status: final.status === 'escalated' ? 'escalated' : 'active',
    botPaused: final.botPaused,
    takenBy: final.takenBy,
    lastMessageAt: fresh?.lastMessageAt?.toISOString() ?? null,
  })
  return ids
}

/** Último mensaje y última entrada del cliente, desde los mensajes (el trigger solo ve INSERT). */
async function recomputeSummary(tx: Tx, conversationId: string): Promise<void> {
  await tx.execute(sql`
    update public.conversations c set
      last_message_at = m.created_at,
      last_message_role = m.role,
      last_message_preview = case when m.deleted_at is not null then 'Mensaje eliminado'
        else left(m.content, 140) end
    from (select created_at, role, content, deleted_at from public.messages
          where conversation_id = ${conversationId} order by created_at desc limit 1) m
    where c.id = ${conversationId}`)
  await tx.execute(sql`
    update public.conversations c set
      last_inbound_at = m.created_at,
      last_inbound_channel_id = m.channel_id,
      last_inbound_provider = (select w.provider from public.whatsapp_channels w where w.id = m.channel_id)
    from (select created_at, channel_id from public.messages
          where conversation_id = ${conversationId} and role = 'user'
          order by created_at desc limit 1) m
    where c.id = ${conversationId}`)
}
