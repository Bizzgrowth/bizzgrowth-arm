import { legalAcceptanceResultSchema } from '@inmobiliaria/contracts'
import { CONSENT_TEXTS } from '@inmobiliaria/contracts/legal'
import { api } from '@/lib/api-client'

/**
 * `POST /v1/users/me/legal-acceptance`: envía la versión del texto que la persona LEYÓ
 * (la del bundle); si la API tiene otra vigente responde 409 y hay que recargar para leerla.
 */
export function acceptLegalTerms() {
  return api.post(
    '/v1/users/me/legal-acceptance',
    { accepted: true, consentVersion: CONSENT_TEXTS.panel_account.version },
    { schema: legalAcceptanceResultSchema },
  )
}
