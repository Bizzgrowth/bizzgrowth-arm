import { z } from 'zod'
import { emailSchema, phoneSchema, userRoleSchema } from './auth'
import {
  hasSomeKey,
  isoDateTimeSchema,
  NOTHING_TO_UPDATE_CHECK,
  paginationQuerySchema,
  queryBooleanSchema,
  unrecognizedKeysError,
  uuidSchema,
} from './common'
import { imageCropSchema } from './images'

/*
 * Equipo del tenant.
 *   GET    /v1/users                   UserListQuery → Paginated<User>   (cualquier rol)
 *   GET    /v1/users/:id               → User
 *   PATCH  /v1/users/me                ProfileUpdateInput → User        (admin/agent; read_only no escribe)
 *   POST   /v1/users/me/avatar         multipart `file` (jpg/png/webp ≤ 2 MB) [+ `source`, `crop`] → User (admin/agent)
 *   DELETE /v1/users/me/avatar         → User (quita avatar y original)
 *   POST   /v1/users/me/legal-acceptance  LegalAcceptanceInput → LegalAcceptanceResult (todo rol)
 *   POST   /v1/users/invite            UserInviteInput → 201 UserInviteResult (admin; 402 PLAN_LIMIT; 409 USER_ALREADY_EXISTS)
 *   POST   /v1/users/:id/resend-invite → UserInviteResult                (admin; solo `invited`, si no 409 INVALID_STATE)
 *   PATCH  /v1/users/:id               UserUpdateInput → User           (admin; O-3 editar usuario)
 *   POST   /v1/users/:id/deactivate    → User (admin; cierra sus sesiones; no a sí mismo ni al último admin)
 *   POST   /v1/users/:id/activate      → User (admin; respeta el límite del plan)
 *   DELETE /v1/users/:id               → Deleted (admin; no a sí mismo ni al último admin)
 *
 * Invitación (corrige S-2/S-3 de v1, que creaba una contraseña temporal que nadie veía y no
 * enviaba correo): se crea el usuario SIN contraseña y se envía un correo con un enlace de un
 * solo uso (`/reset-password?token=…&invite=1`, válido 7 días) para que el invitado defina su
 * contraseña con `POST /auth/reset-password`. Mientras no la defina, `status = 'invited'`.
 */

export const USER_STATUSES = ['active', 'invited', 'inactive'] as const
export const userStatusSchema = z.enum(USER_STATUSES)
export type UserStatus = z.infer<typeof userStatusSchema>

const fullNameSchema = z
  .string()
  .trim()
  .min(2, 'El nombre debe tener al menos 2 caracteres')
  .max(120, 'Máximo 120 caracteres')

export const userSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  email: z.string(),
  fullName: z.string(),
  avatarUrl: z.string().nullable(),
  /** Original del avatar (para reajustarlo con el editor) y encuadre aplicado. */
  avatarSourceUrl: z.string().nullable(),
  avatarCrop: imageCropSchema.nullable(),
  phone: z.string().nullable(),
  role: userRoleSchema,
  isActive: z.boolean(),
  status: userStatusSchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type User = z.infer<typeof userSchema>

export const userListQuerySchema = paginationQuerySchema.extend({
  role: userRoleSchema.optional(),
  isActive: queryBooleanSchema.optional(),
  /** Busca en nombre y correo. */
  search: z.string().trim().max(100).optional(),
})
export type UserListQuery = z.infer<typeof userListQuerySchema>

export const userInviteSchema = z.object({
  email: emailSchema,
  fullName: fullNameSchema,
  role: userRoleSchema.default('agent'),
  phone: phoneSchema.optional(),
})
export type UserInviteInput = z.infer<typeof userInviteSchema>

/** Edición por un admin (O-3). Cambiar `email` no está permitido (identidad de login). */
export const userUpdateSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    phone: phoneSchema.nullable().optional(),
    avatarUrl: z.string().max(2048).nullable().optional(),
    role: userRoleSchema.optional(),
  })
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type UserUpdateInput = z.infer<typeof userUpdateSchema>

/** Edición del propio perfil (admin/agent; RLS impide escribir a read_only). */
export const profileUpdateSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    phone: phoneSchema.nullable().optional(),
    avatarUrl: z.string().max(2048).nullable().optional(),
  })
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>

/**
 * Resultado de invitar/reenviar. `inviteUrl` solo viene si el correo NO se pudo enviar
 * (SMTP no configurado o fallo), para que el admin comparta el enlace por otro medio.
 */
export const userInviteResultSchema = z.object({
  user: userSchema,
  emailSent: z.boolean(),
  inviteUrl: z.string().nullable(),
})
export type UserInviteResult = z.infer<typeof userInviteResultSchema>

/** Avatar: tamaño y tipos permitidos (`POST /v1/users/me/avatar`). */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

/**
 * aceptación de los términos y la autorización de datos de la PROPIA cuenta del panel
 * (`panel_account`, Ley 1581 art. 9) cuando no quedó al activar la cuenta o cambió la versión
 * del texto. `consentVersion` = versión que leyó la persona: si ya no es la vigente → 409
 * (debe leer el texto nuevo). La API guarda versión + SHA-256 del texto, IP, navegador y canal.
 */
export const legalAcceptanceSchema = z.strictObject(
  {
    accepted: z.literal(true, 'Debes aceptar los términos y la autorización de datos'),
    consentVersion: z.string().min(1).max(60),
  },
  { error: unrecognizedKeysError },
)
export type LegalAcceptanceInput = z.infer<typeof legalAcceptanceSchema>

export const legalAcceptanceResultSchema = z.object({
  /** Versión del texto aceptado y versión de los términos a los que remite. */
  consentVersion: z.string(),
  documentVersion: z.string(),
  /** Ya tenía la aceptación vigente: no se duplicó la evidencia. */
  alreadyAccepted: z.boolean(),
})
export type LegalAcceptanceResult = z.infer<typeof legalAcceptanceResultSchema>
