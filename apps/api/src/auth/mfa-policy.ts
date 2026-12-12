import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context'
import { AppError } from '../lib/errors'

/**
 * 2FA obligatoria (ASVS 6.3.3 / ISO 27001 A.8.5 para cuentas privilegiadas): si la política
 * la exige y el usuario aún no la configuró, `/v1/*` responde 403 `MFA_SETUP_REQUIRED`.
 * `/auth/*` (sesión, seguridad y alta de 2FA) sigue disponible para poder configurarla.
 * Las API keys no aplican (no son sesiones interactivas; nunca tienen rol admin).
 */
export function requireMfaSetup(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.var.auth.mfaSetupRequired && !c.var.auth.apiKey) {
      throw new AppError(
        403,
        'MFA_SETUP_REQUIRED',
        'Tu rol exige la verificación en dos pasos. Actívala en Mi cuenta › Seguridad para continuar',
      )
    }
    await next()
  }
}
