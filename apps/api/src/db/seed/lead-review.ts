import { leadCloseSuggestions } from '../schema'
import { at, type SeedCtx } from './context'

/**
 * una sugerencia de cierre pendiente del asistente por tenant (lead en negociación, con un
 * mensaje del cliente de su conversación como evidencia). Mínimo para que la tabla tenga filas de
 * los dos tenants (pruebas de RLS) y para ver el aviso en el panel.
 */
export async function seedLeadReview(ctx: SeedCtx, leadIds: string[]) {
  const { tx, id, tenantId, base } = ctx
  const leadId = leadIds[4]
  if (!leadId) return
  await tx
    .insert(leadCloseSuggestions)
    .values({
      id: id('close-suggestion:negotiating'),
      tenantId,
      leadId,
      suggestedStatus: 'won',
      reason: 'El cliente dice que ya decidió y quiere firmar.',
      conversationId: id('conversation:4'),
      evidenceMessageId: id('conversation:4:msg:2'),
      // Mismo texto que el mensaje 2 de la conversación 4 (seed/crm.ts).
      evidenceText: 'Ya lo decidí: me quedo con el apartamento. ¿Cuándo firmamos el contrato?',
      evidenceAt: at(base, -6, 2),
    })
    .onConflictDoNothing()
}
