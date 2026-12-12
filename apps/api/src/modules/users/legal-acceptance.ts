import type { LegalAcceptanceInput, LegalAcceptanceResult } from '@inmobiliaria/contracts'
import { acceptPanelTerms, currentPanelAcceptance } from '../../auth/legal-acceptance'
import type { AppDeps } from '../../context'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'

/**
 * `POST /v1/users/me/legal-acceptance`: la propia persona acepta los términos y la
 * autorización de datos de su cuenta (`panel_account`) desde la pantalla del panel. Registra la
 * evidencia con versión + SHA-256 del texto, IP real, navegador y canal `web` (igual que al
 * activar la cuenta). Solo con sesión: una API key no es el titular (mismo 404 que no existir).
 * Si la versión que leyó ya no es la vigente → 409: debe leer el texto nuevo antes de aceptar.
 */
export async function acceptLegal(
  deps: Pick<AppDeps, 'dbs'>,
  scope: Scope,
  input: LegalAcceptanceInput,
  userAgent: string | null,
): Promise<LegalAcceptanceResult> {
  if (scope.auth.apiKey) throw errors.notFound()
  const current = currentPanelAcceptance()
  if (input.consentVersion !== current.consentVersion) {
    throw errors.conflict(
      'El texto de los términos se actualizó. Recarga la página y léelo antes de aceptarlo.',
    )
  }
  const ip = scope.clientIp && scope.clientIp !== 'unknown' ? scope.clientIp : null
  const { alreadyAccepted } = await acceptPanelTerms(
    deps.dbs.admin,
    { id: scope.auth.userId, tenantId: scope.auth.tenant.id },
    { ip, userAgent },
  )
  return { ...current, alreadyAccepted }
}
