import { isInformationalEscalation } from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { readPublishedAssistantConfig } from '../assistant/runtime'

/**
 * ¿esta escalación del Empleado IA traspasa el chat (lo marca «escalado» y pausa la IA)?
 * Se decide con el nodo Escalación publicado (config en el CRM, no quemada):
 *  - `pause_bot` apagado → ninguna pausa;
 *  - motivo informativo (`complex_question`: dato faltante, pregunta para un asesor) con
 *    `keep_active_on_info` encendido (por defecto) → solo avisa al equipo, la IA sigue;
 *  - el resto (pide una persona, queja, negociación, riesgo…) → traspaso.
 */
export async function holdsConversation(
  tx: Tx,
  tenantId: string,
  reason: string,
): Promise<boolean> {
  const { config } = await readPublishedAssistantConfig(tx, tenantId)
  const node = config.nodes.escalation
  if (!node.pause_bot) return false
  return !(isInformationalEscalation(reason) && node.keep_active_on_info)
}
