import { COLD_FOLLOWUP_OPTION_IDS, type MessageChoice } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { leads } from '../../../db/schema'
import { errorMessage } from '../../../integrations/http'
import { auditSystem } from '../../../lib/audit'
import { contactHashKeys } from '../../data-rights/contact-hash'
import { markNoContact } from '../no-contact'
import type { PipelineDeps } from '../pipeline/shared'
import { botCtx, logStep } from '../store'

/*
 * Respuesta a los botones de la plantilla `seguimiento_cliente` (seguimiento en frío por la
 * API oficial). La elección llega resuelta por el menú del mensaje (`menus/resolve.ts`: id
 * del botón o, si lo escribe, el texto de la opción); aquí no se adivina nada del texto.
 *  - «Ya no busco» → la MISMA baja de (`markNoContact`, `opt_out`): nada proactivo le vuelve
 *    a salir; si escribe, se le responde. La IA responde después en el turno normal (ve la
 *    elección en el historial).
 *  - «Sí, cuéntame» → nada que registrar: sigue la conversación normal con la IA.
 * Nunca lanza: si falla, queda en el log y la IA igual responde.
 */

export interface FollowupReplyInput {
  tenantId: string
  leadId: string
  phone: string
  choice: MessageChoice | null
  now: Date
}

/** `true` si el cliente pidió la baja con el botón y quedó registrada. */
export async function handleFollowupReply(
  deps: PipelineDeps,
  i: FollowupReplyInput,
): Promise<boolean> {
  if (i.choice?.optionId !== COLD_FOLLOWUP_OPTION_IDS.stop) return false
  try {
    const marked = await deps.data.withTenant(botCtx(i.tenantId), async (tx) => {
      const [lead] = await tx.select().from(leads).where(eq(leads.id, i.leadId))
      if (!lead) return false
      const ok = await markNoContact(
        tx,
        {
          tenantId: i.tenantId,
          lead,
          name: lead.name,
          keys: contactHashKeys(deps.env),
        },
        `Pulsó «Ya no busco» en el seguimiento (${i.now.toISOString().slice(0, 10)})`,
      )
      if (!ok) return false
      const stamp = i.now.toISOString().slice(0, 10)
      const note = `[${stamp}] Pulsó «Ya no busco» en el seguimiento: no le salen recordatorios, avisos, seguimientos ni encuestas. Si vuelve a escribir, se le responde.`
      await tx
        .update(leads)
        .set({ notes: [lead.notes, note].filter(Boolean).join('\n') })
        .where(eq(leads.id, lead.id))
      await auditSystem(tx, {
        tenantId: i.tenantId,
        action: 'lead.no_contact',
        entity: 'lead',
        entityId: lead.id,
        diff: { source: 'opt_out', by: 'cold_followup_button' },
      })
      return true
    })
    if (marked) {
      await logStep(deps, {
        tenantId: i.tenantId,
        phone: i.phone,
        leadId: i.leadId,
        step: 'lead_context',
        status: 'ok',
        details: { reason: 'cold_followup_stop', automation: 'cold_followup' },
      })
    }
    return marked
  } catch (err) {
    deps.logger.warn(
      { err: errorMessage(err), tenantId: i.tenantId },
      'no se pudo registrar la baja del seguimiento',
    )
    return false
  }
}
