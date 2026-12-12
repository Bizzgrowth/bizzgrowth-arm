import { and, eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations, messages } from '../../db/schema'

/*
 * (a): la fila de la conversación en la Bandeja muestra el último mensaje
 * (`conversations.last_message_preview`). El trigger de `messages` solo ve INSERT, así que al
 * eliminar el último mensaje (CRM, celular del negocio o cliente) la lista seguía mostrando su
 * texto como si nada. Aquí se deja «Mensaje eliminado», igual que las citas y las vistas previas.
 */

export const REMOVED_PREVIEW = 'Mensaje eliminado'

/** Si el mensaje eliminado es el último de su conversación, su vista previa pasa a «Mensaje eliminado». */
export async function markPreviewRemoved(
  tx: Tx,
  row: Pick<typeof messages.$inferSelect, 'id' | 'conversationId'>,
): Promise<void> {
  await tx
    .update(conversations)
    .set({ lastMessagePreview: REMOVED_PREVIEW })
    .where(
      and(
        eq(conversations.id, row.conversationId),
        // Comparación en la base (microsegundos): `Date` de JS solo llega a milisegundos.
        sql`${conversations.lastMessageAt} = (select m.created_at from ${messages} m where m.id = ${row.id})`,
      ),
    )
}
