import type { AppDeps } from '../../../context'
import { getPublishedAssistantConfig } from '../../assistant/runtime'
import { type SpamSettings, spamSettingsOf } from './classify'

/*
 * Spam de contenido del Empleado IA (ASISTENTE-CONFIGURABLE.md §25):
 *  - `patterns.ts` / `signals.ts`: señales baratas (enlaces, premios, phishing, cadenas, empleo,
 *    promoción, difusión, encuestas) e interés inmobiliario (veto);
 *  - `classify.ts`: tres bandas (spam / dudoso → pista a la IA / limpio) según la sensibilidad;
 *  - `gate.ts`: en el pipeline de entrada, antes del turno (lo marcado no gasta IA) y la
 *    reactivación automática por interés inmobiliario claro;
 *  - `agent.ts`: `marcar_spam` de la IA, validado (nunca a quien habla de inmuebles);
 *  - `mark.ts` / `state.ts`: pausa `spam` + `leads.spam_at` + nota interna, sin escalar.
 * «No es spam» (Bandeja) vive en `inbox/not-spam.ts`.
 */

export { type AgentMarkResult, agentMarkSpam, SPAM_REFUSAL_TEXT } from './agent'
export { classifySpam, type SpamSettings, type SpamVerdict, spamSettingsOf } from './classify'
export { isForeign, portalHosts, spamGate, spamReactivate } from './gate'
export { clearSpam, markSpam, SPAM_NOTE_PREFIX } from './mark'
export { inboxSpamOf, spamStateOf } from './state'

/** Ajustes del detector de la versión publicada del asistente (nodo Reglas y límites). */
export async function spamSettingsFor(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
): Promise<SpamSettings> {
  const published = await getPublishedAssistantConfig(deps.data, tenantId)
  return spamSettingsOf(published.config.nodes.rules)
}
