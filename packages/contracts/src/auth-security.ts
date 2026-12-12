import { z } from 'zod'

/*
 * Seguridad de la cuenta (ISO/IEC 27001 A.5.17, A.8.5, A.8.15; OWASP ASVS V6/V7):
 *   GET    /auth/config                       → AuthPublicConfig (sin sesión)
 *   GET    /auth/security                     → SecurityOverview
 *   PATCH  /auth/security                     SecuritySettingsUpdate → SecurityOverview
 *   GET    /auth/security/sessions            → { items: AuthSessionItem[] }
 *   DELETE /auth/security/sessions/:id        → { id, revoked: true }
 *   POST   /auth/security/sessions/revoke-others → { revoked: number }
 *   GET    /auth/security/events              → { items: AuthEvent[] } (últimos 30 del usuario)
 * Verificación en dos pasos (Better Auth `twoFactor`, cuerpos de Better Auth):
 *   POST /auth/two-factor/enable { password } → { totpURI, backupCodes }
 *   POST /auth/two-factor/verify-totp { code, trustDevice? } (activar o completar el login)
 *   POST /auth/two-factor/verify-backup-code { code, trustDevice? }
 *   POST /auth/two-factor/generate-backup-codes { password } → { backupCodes }
 *   POST /auth/two-factor/disable { password }
 */

export const CAPTCHA_PROVIDERS = ['turnstile', 'hcaptcha'] as const
export type CaptchaProvider = (typeof CAPTCHA_PROVIDERS)[number]

/** Configuración pública de autenticación para la web (no contiene secretos). */
export const authPublicConfigSchema = z.object({
  /** Reto anti-bots de los formularios sin sesión; `null` si no hay clave configurada. */
  captcha: z.object({ provider: z.enum(CAPTCHA_PROVIDERS), siteKey: z.string() }).nullable(),
  /**
   * el servidor exige el reto (producción). Con `captcha: null` el formulario no se puede
   * enviar (la API lo rechaza): la web lo muestra como no disponible en vez de dejar intentarlo.
   */
  captchaRequired: z.boolean().default(false),
  /** El registro exige confirmar el correo antes de entrar. */
  emailVerificationRequired: z.boolean(),
  passwordMinLength: z.number().int(),
  passwordMaxLength: z.number().int(),
})
export type AuthPublicConfig = z.infer<typeof authPublicConfigSchema>

export const AUTH_EVENT_TYPES = [
  'sign_in',
  'sign_in_failed',
  'sign_in_locked',
  'sign_in_mfa_challenge',
  'mfa_failed',
  'mfa_locked',
  'sign_out',
  'password_reset_requested',
  'password_reset',
  'password_changed',
  'email_verified',
  'mfa_enabled',
  'mfa_disabled',
  'mfa_backup_codes_regenerated',
  'session_revoked',
  'sessions_revoked',
  'new_device_notified',
] as const
export type AuthEventType = (typeof AUTH_EVENT_TYPES)[number]

/** Etiquetas en español de los eventos de acceso. */
export const AUTH_EVENT_LABELS: Record<AuthEventType, string> = {
  sign_in: 'Inicio de sesión',
  sign_in_failed: 'Intento de inicio de sesión fallido',
  sign_in_locked: 'Inicio de sesión bloqueado por intentos',
  sign_in_mfa_challenge: 'Contraseña correcta, falta el código de verificación',
  mfa_failed: 'Código de verificación incorrecto',
  mfa_locked: 'Verificación en dos pasos bloqueada por intentos',
  sign_out: 'Cierre de sesión',
  password_reset_requested: 'Solicitud de restablecimiento de contraseña',
  password_reset: 'Contraseña restablecida',
  password_changed: 'Contraseña cambiada',
  email_verified: 'Correo confirmado',
  mfa_enabled: 'Verificación en dos pasos activada',
  mfa_disabled: 'Verificación en dos pasos desactivada',
  mfa_backup_codes_regenerated: 'Códigos de recuperación regenerados',
  session_revoked: 'Sesión cerrada en otro dispositivo',
  sessions_revoked: 'Sesiones cerradas en otros dispositivos',
  new_device_notified: 'Aviso de inicio de sesión desde un dispositivo nuevo',
}

/** Dispositivo deducido del user-agent (sin huellas adicionales). */
export const deviceInfoSchema = z.object({
  browser: z.string(),
  os: z.string(),
  mobile: z.boolean(),
  label: z.string(),
})
export type DeviceInfo = z.infer<typeof deviceInfoSchema>

export const authSessionItemSchema = z.object({
  id: z.string(),
  current: z.boolean(),
  createdAt: z.string(),
  lastActiveAt: z.string(),
  expiresAt: z.string(),
  ipAddress: z.string().nullable(),
  device: deviceInfoSchema,
})
export type AuthSessionItem = z.infer<typeof authSessionItemSchema>

export const authEventSchema = z.object({
  id: z.string(),
  type: z.enum(AUTH_EVENT_TYPES),
  success: z.boolean(),
  createdAt: z.string(),
  ipAddress: z.string().nullable(),
  device: deviceInfoSchema,
})
export type AuthEvent = z.infer<typeof authEventSchema>

export const securityOverviewSchema = z.object({
  twoFactorEnabled: z.boolean(),
  /**
   * La política exige 2FA a este usuario: la de su inmobiliaria (`settings.mfa_required_for`)
   * o el mínimo de la plataforma (`AUTH_REQUIRE_MFA_FOR_ADMINS`).
   */
  twoFactorRequired: z.boolean(),
  /** Mínimo de la plataforma: con `admins` la inmobiliaria no puede bajar de "administradores". */
  mfaPlatformMinimum: z.enum(['none', 'admins']),
  /** Correo de aviso al iniciar sesión desde un dispositivo nuevo. */
  notifyNewSignIn: z.boolean(),
  emailVerified: z.boolean(),
  /** Fecha del último cambio de contraseña (o creación de la cuenta). */
  passwordChangedAt: z.string().nullable(),
})
export type SecurityOverview = z.infer<typeof securityOverviewSchema>

export const securitySettingsUpdateSchema = z.object({ notifyNewSignIn: z.boolean() }).strict()
export type SecuritySettingsUpdate = z.infer<typeof securitySettingsUpdateSchema>

/** Códigos de error de autenticación que la web traduce (además de los de Better Auth). */
export const AUTH_ERROR_CODES = {
  /** Mensaje genérico: correo inexistente, clave errónea, cuenta desactivada o sin verificar. */
  invalidCredentials: 'INVALID_EMAIL_OR_PASSWORD',
  /** Demasiados intentos para esa cuenta o IP: esperar `retryAfter` segundos. */
  locked: 'TOO_MANY_ATTEMPTS',
  passwordCompromised: 'PASSWORD_COMPROMISED',
  passwordWeak: 'PASSWORD_TOO_WEAK',
  mfaSetupRequired: 'MFA_SETUP_REQUIRED',
  captchaFailed: 'CAPTCHA_FAILED',
} as const
