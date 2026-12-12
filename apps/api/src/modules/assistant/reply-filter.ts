import type { AssistantConfig } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import { codeSignal, SAFE_OUT_OF_ROLE_REPLY } from '../messaging/code-filter'
import { addressRulesForLead } from '../messaging/location-privacy'
import { type FilterFinding, filterOutgoing } from '../messaging/output-filter'
import { formatReplyText } from '../messaging/reply-format'
import { botCtx } from '../messaging/store'
import { stripInternalMarkers } from './internal-markers'
import { ownerNames } from './knowledge'

/*
 * Filtro de salida del turno (última barrera antes del cliente), común al pipeline y al chat de
 * prueba: datos privados enmascarados (`output-filter.ts`: teléfonos, correos, propietarios,
 * direcciones, credenciales) y, las oraciones con frases de "Nunca decir" marcadas
 * con bloqueo en el nodo Reglas. Lo que la inmobiliaria escribió en sus instrucciones o en su
 * guía de bienvenida (p. ej. su línea pública) sí puede salir.
 * si la respuesta trae código, comandos, SQL, JSON o etiquetas (`code-filter.ts`), se
 * reemplaza ENTERA por una respuesta segura que vuelve a la venta (hallazgo `code`).
 * lo que sale se deja legible (párrafos con una línea en blanco: `reply-format.ts`).
 * sin marcas internas del historial (`internal-markers.ts`) y los enlaces propios
 * (`PUBLIC_APP_URL`: catálogo y fichas) salen intactos aunque lleven números largos.
 */

export interface ReplyFilterInput {
  tenantId: string
  /** Lead del turno (el ficticio en el chat de prueba: no tiene visitas confirmadas). */
  leadId: string
  config: AssistantConfig
  text: string
  /** Lo que escribió el cliente en esta conversación. */
  clientText: string
  leadPhones: (string | null | undefined)[]
  leadEmails: (string | null | undefined)[]
}

export interface ReplyFilterResult {
  text: string
  findings: FilterFinding[]
  /** Oraciones quitadas por "Nunca decir". */
  blockedSentences: number
}

export async function filterAgentReply(
  deps: Pick<AppDeps, 'data'> & { env?: Pick<AppDeps['env'], 'PUBLIC_APP_URL'> },
  input: ReplyFilterInput,
): Promise<ReplyFilterResult> {
  const { tenantId, config } = input
  const { names, addresses } = await deps.data.withTenant(botCtx(tenantId), async (tx) => ({
    names: await ownerNames(tx, tenantId),
    // Direcciones de propiedades aproximadas sin visita confirmada de ESTE lead.
    addresses: await addressRulesForLead(tx, tenantId, input.leadId),
  }))
  const rules = config.nodes.rules
  const filtered = filterOutgoing(stripInternalMarkers(input.text), {
    ownUrls: deps.env ? [deps.env.PUBLIC_APP_URL] : [],
    privateNames: names,
    privateAddresses: addresses.private,
    allowedAddresses: addresses.allowed,
    leadPhones: input.leadPhones,
    leadEmails: input.leadEmails,
    allowedText: [
      input.clientText,
      rules.extra_instructions,
      config.nodes.welcome.greeting_guide,
    ].join('\n'),
    blockedPhrases: rules.never_say.filter((r) => r.block_in_output).map((r) => r.text),
  })
  const code = codeSignal(filtered.text)
  if (code) {
    return {
      text: SAFE_OUT_OF_ROLE_REPLY,
      findings: [...filtered.findings, { kind: 'code', hint: code }],
      blockedSentences: filtered.findings.filter((f) => f.kind === 'never_say').length,
    }
  }
  return {
    text: formatReplyText(filtered.text),
    findings: filtered.findings,
    blockedSentences: filtered.findings.filter((f) => f.kind === 'never_say').length,
  }
}
