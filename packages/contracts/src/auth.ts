import { z } from 'zod'
import { uuidSchema } from './common'
import { USER_ROLES } from './enums'
import { checkPasswordRules, PASSWORD_ISSUE_MESSAGES, PASSWORD_MAX_LENGTH } from './password-policy'
import { PERMISSIONS } from './permissions'

/*
 * Autenticación (Better Auth en `/auth/*` de la API; la web lo llama como `/api/auth/*`).
 * Endpoints de Better Auth usados por la web (cuerpos definidos por Better Auth; la API solo
 * expone una lista blanca, el resto responde 404):
 *   POST /auth/sign-in/email          { email, password, rememberMe? }   → cookie de sesión, o
 *                                     { twoFactorRedirect: true } si falta el código 2FA.
 *                                     Cualquier fallo → 401 INVALID_EMAIL_OR_PASSWORD (genérico);
 *                                     bloqueo por intentos → 429 TOO_MANY_ATTEMPTS + Retry-After.
 *   POST /auth/sign-out
 *   GET  /auth/get-session            → AuthSession | null   (plugin customSession)
 *   POST /auth/request-password-reset { email, redirectTo }   → siempre 200 (no revela correos)
 *   POST /auth/reset-password         { newPassword, token }
 *   POST /auth/change-password        { currentPassword, newPassword, revokeOtherSessions? }
 *   GET  /auth/verify-email?token=…   (enlace del correo de confirmación)
 *   POST /auth/send-verification-email { email, callbackURL } → siempre 200
 *   /auth/two-factor/*                (ver auth-security.ts)
 * Endpoints propios:
 *   GET  /auth/config                 → AuthPublicConfig
 *   POST /auth/register-tenant        RegisterTenantInput → 201 RegisterTenantResult (+ cookie
 *                                     si no se exige verificación de correo)
 *   GET  /auth/me                     → Me
 *   /auth/security/*                  (ver auth-security.ts)
 * El registro público de Better Auth (`/auth/sign-up/email`) está DESHABILITADO: los usuarios
 * nacen con `register-tenant` (admin) o con una invitación (`POST /v1/users/invite`).
 */

/** Roles de usuario dentro de un tenant. */
export const userRoleSchema = z.enum(USER_ROLES)

/** Permiso `<recurso>:<acción>` (matriz en permissions.ts, que no importa Zod). */
export const permissionSchema = z.enum(PERMISSIONS)

/**
 * Contraseña nueva (registro, restablecer, cambiar): 12–128 caracteres, sin reglas de
 * composición; rechaza repetitivas, secuencias y espacios en blanco (ver password-policy.ts).
 * La API añade la lista de contraseñas comunes y los datos personales del usuario.
 */
export const passwordSchema = z.string().superRefine((value, ctx) => {
  const issue = checkPasswordRules(value)
  if (issue) ctx.addIssue({ code: 'custom', message: PASSWORD_ISSUE_MESSAGES[issue] })
})

export const emailSchema = z
  .string()
  .trim()
  .min(1, 'El correo es obligatorio')
  .toLowerCase()
  .pipe(z.email('Correo electrónico inválido'))

/**
 * Teléfono de contacto tal como lo escribe el usuario (dígitos, espacios, +, -, paréntesis;
 * 7 a 20 caracteres). La API lo normaliza a E.164 con `normalizePhone` (common.ts) cuando puede.
 */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^[\d\s\-+()]{7,20}$/, 'Número de teléfono inválido')

/** Inicio de sesión (cuerpo de `POST /auth/sign-in/email` de Better Auth). */
export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'La contraseña es obligatoria').max(PASSWORD_MAX_LENGTH),
  rememberMe: z.boolean().optional(),
})
export type SignInInput = z.infer<typeof signInSchema>

/**
 * Registro atómico de inmobiliaria + usuario administrador.
 * `POST /api/auth/register-tenant` → `{ success: true, data: RegisterTenantResult }`
 * y deja la cookie de sesión establecida. Correo repetido → 409 `USER_ALREADY_EXISTS`.
 */
export const registerTenantSchema = z.object({
  tenantName: z
    .string()
    .trim()
    .min(2, 'El nombre de la inmobiliaria debe tener al menos 2 caracteres')
    .max(120, 'Máximo 120 caracteres'),
  fullName: z
    .string()
    .trim()
    .min(2, 'El nombre debe tener al menos 2 caracteres')
    .max(120, 'Máximo 120 caracteres'),
  email: emailSchema,
  phone: phoneSchema.optional(),
  password: passwordSchema,
  /**
   * Campo trampa (honeypot): invisible para personas; si llega con texto, la API responde
   * igual que un registro correcto pero no crea nada.
   */
  website: z.string().max(500).optional(),
  /** Token de Turnstile/hCaptcha cuando la API lo exige (`GET /auth/config`). */
  captchaToken: z.string().max(4096).optional(),
})
export type RegisterTenantInput = z.infer<typeof registerTenantSchema>

/**
 * Con verificación de correo los identificadores vienen en `null`: la respuesta es idéntica
 * exista o no el correo (no revela cuentas) y no hay sesión hasta confirmar.
 */
export const registerTenantResultSchema = z.object({
  tenantId: z.string().nullable(),
  tenantSlug: z.string().nullable(),
  userId: z.string().nullable(),
  /**
   * `true`: se envió un correo para confirmar la dirección y NO hay sesión todavía (el enlace
   * del correo confirma e inicia sesión). `false`: la sesión quedó abierta (correo no
   * configurado o verificación desactivada).
   */
  verificationRequired: z.boolean(),
})
export type RegisterTenantResult = z.infer<typeof registerTenantResultSchema>

/** "Olvidé mi contraseña" (`POST /auth/request-password-reset`). */
export const forgotPasswordSchema = z.object({
  email: emailSchema,
  /** URL de la web a la que vuelve el enlace (`/reset-password`). Debe ser de PUBLIC_APP_URL. */
  redirectTo: z.url().optional(),
})
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>

/** Nueva contraseña (`POST /auth/reset-password`); también completa una invitación. */
export const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Token requerido'),
  newPassword: passwordSchema,
})
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>

/**
 * Sesión que consume la web (`GET /api/auth/get-session`, plugin `customSession` de Better Auth).
 * La respuesta es `null` cuando no hay sesión (o el usuario está desactivado / sin perfil).
 */
export const authSessionSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    name: z.string(),
    image: z.string().nullish(),
    role: userRoleSchema,
    /** Verificación en dos pasos (TOTP) activa. */
    twoFactorEnabled: z.boolean().optional(),
    /**
     * Es superadministrador de la PLATAFORMA (`platform_admins`): la web muestra el acceso
     * a `/plataforma`. Solo informativo: la API vuelve a comprobarlo (y exige 2FA) en cada
     * petición a `/platform/*`.
     */
    platformAdmin: z.boolean().optional(),
  }),
  session: z.object({
    id: z.string(),
    expiresAt: z.coerce.date(),
    /**
     * La política exige verificación en dos pasos a este usuario (la de su inmobiliaria,
     * `settings.mfa_required_for`, o el mínimo de la plataforma `AUTH_REQUIRE_MFA_FOR_ADMINS`)
     * y aún no la configuró: la API responde 403 `MFA_SETUP_REQUIRED` en `/v1/*` y la web lo
     * lleva a `/security-setup`.
     */
    mfaSetupRequired: z.boolean().optional(),
    /** La política exige 2FA a este usuario (la tenga o no): no puede desactivarla. */
    mfaRequired: z.boolean().optional(),
    /**
     * no tiene la aceptación VIGENTE de los términos y la autorización de datos de su
     * cuenta (`panel_account` con la versión actual del texto y de los términos): la web muestra
     * la pantalla de aceptación (no evitable) antes del panel. Ausente = la tiene.
     */
    legalAcceptanceRequired: z.boolean().optional(),
  }),
  tenant: z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    logoUrl: z.string().nullish(),
    /** Zona horaria IANA del tenant (`settings.timezone`); fechas y citas se muestran en ella. */
    timezone: z.string().optional(),
    /** La plataforma suspendió la inmobiliaria: el panel muestra un aviso. */
    suspended: z.boolean().optional(),
    /** Sin número de contacto público válido: no se publica en el portal; el panel avisa. */
    contactMissing: z.boolean().optional(),
  }),
})
export type AuthSession = z.infer<typeof authSessionSchema>

/** `GET /auth/me`: perfil completo + tenant + rol + permisos efectivos. */
export const meSchema = z.object({
  user: z.object({
    id: uuidSchema,
    email: z.string(),
    fullName: z.string(),
    phone: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    emailVerified: z.boolean(),
  }),
  tenant: z.object({
    id: uuidSchema,
    name: z.string(),
    slug: z.string(),
    logoUrl: z.string().nullable(),
    plan: z.string(),
    timezone: z.string(),
  }),
  role: userRoleSchema,
  permissions: z.array(permissionSchema),
  session: z.object({ id: z.string(), expiresAt: z.string() }),
})
export type Me = z.infer<typeof meSchema>
