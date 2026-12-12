import { z } from 'zod'
import { isoDateTimeSchema, paginationQuerySchema, phoneE164Schema, uuidSchema } from './common'
import { moderationOverviewSchema } from './moderation'
import { PLATFORM_PERMISSIONS, PLATFORM_ROLES } from './permissions'
import { slugSchema } from './tenants'

/*
 * Consola de PLATAFORMA: superadministración de Bizzgrowth ARM, fuera del panel de cada
 * inmobiliaria. Solo usuarios de `platform_admins` (asignados por la CLI del servidor) con 2FA
 * activa; para cualquier otro actor estas rutas no existen (404 genérico).
 *
 *   GET   /platform/me                              → PlatformMe
 *   GET   /platform/overview                        → PlatformOverview
 *   GET   /platform/partner-requests                PartnerRequestListQuery → Paginated<PartnerRequestSummary>
 *   GET   /platform/partner-requests/:id            → PartnerRequestDetail
 *   PATCH /platform/partner-requests/:id            PartnerRequestUpdateInput → PartnerRequestDetail
 *   POST  /platform/partner-requests/:id/approve    PartnerRequestApproveInput → 201 PartnerRequestApproveResult
 *   GET   /platform/tenants                         PlatformTenantListQuery → Paginated<PlatformTenantSummary>
 *   GET   /platform/tenants/:id                     → PlatformTenantDetail
 *   PATCH /platform/tenants/:id                     PlatformTenantUpdateInput → PlatformTenantDetail
 *   POST  /platform/tenants/:id/suspend             PlatformTenantSuspendInput → PlatformTenantDetail
 *   POST  /platform/tenants/:id/reactivate          → PlatformTenantDetail
 *   POST  /platform/tenants/:id/resend-invite       → PlatformInvitation (admin que aún no activó)
 *   GET   /platform/audit-log                       PlatformAuditQuery → Paginated<PlatformAuditEntry>
 *
 * Toda escritura queda en `audit_log` con `actor_type = 'platform'` (tenant afectado o null).
 * La plataforma NUNCA ve ni fija contraseñas: el administrador de la inmobiliaria nueva recibe
 * una invitación (enlace de un solo uso) y crea la suya.
 */

/** Estado operativo de la inmobiliaria: `suspended` = panel con aviso y fuera del portal. */
export const TENANT_STATUSES = ['active', 'suspended'] as const
export const tenantStatusSchema = z.enum(TENANT_STATUSES)
export type TenantStatus = z.infer<typeof tenantStatusSchema>

/**
 * Estados de una solicitud (mismos valores que `partner_requests.status`, tabla compartida con
 * el formulario público del portal): nueva, contactada, aprobada, rechazada.
 */
export const PLATFORM_REQUEST_STATUSES = ['new', 'contacted', 'approved', 'rejected'] as const
export const platformRequestStatusSchema = z.enum(PLATFORM_REQUEST_STATUSES)
export type PlatformRequestStatus = z.infer<typeof platformRequestStatusSchema>

/** Rangos de inmuebles del formulario (`partner_requests.property_range`). */
export const PLATFORM_PROPERTY_RANGES = ['1-20', '21-100', '101-500', '500+'] as const

export const platformRoleSchema = z.enum(PLATFORM_ROLES)

export const platformMeSchema = z.object({
  userId: uuidSchema,
  email: z.string(),
  fullName: z.string(),
  role: platformRoleSchema,
  permissions: z.array(z.enum(PLATFORM_PERMISSIONS)),
})
export type PlatformMe = z.infer<typeof platformMeSchema>

export const platformOverviewSchema = z.object({
  requests: z.object({
    new: z.number().int().nonnegative(),
    contacted: z.number().int().nonnegative(),
    approved: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
  }),
  tenants: z.object({
    total: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    suspended: z.number().int().nonnegative(),
    /** Activas con el catálogo visible en el portal. */
    inPortal: z.number().int().nonnegative(),
  }),
  /** Cola de moderación. */
  moderation: moderationOverviewSchema.optional(),
})
export type PlatformOverview = z.infer<typeof platformOverviewSchema>

const searchSchema = z.string().trim().min(1).max(120).optional()

// --- Solicitudes ----------------------------------------------------------------------------

export const partnerRequestListQuerySchema = paginationQuerySchema.extend({
  status: platformRequestStatusSchema.optional(),
  /** Busca en empresa, contacto, correo, NIT y ciudades. */
  q: searchSchema,
})
export type PartnerRequestListQuery = z.infer<typeof partnerRequestListQuerySchema>

export const partnerRequestSummarySchema = z.object({
  id: uuidSchema,
  companyName: z.string(),
  contactName: z.string(),
  email: z.string(),
  phone: z.string(),
  cities: z.string(),
  propertyRange: z.string(),
  status: platformRequestStatusSchema,
  hasNotes: z.boolean(),
  createdAt: isoDateTimeSchema,
  reviewedAt: isoDateTimeSchema.nullable(),
})
export type PartnerRequestSummary = z.infer<typeof partnerRequestSummarySchema>

export const platformTenantRefSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
})

export const partnerRequestDetailSchema = partnerRequestSummarySchema.extend({
  nit: z.string().nullable(),
  contactRole: z.string().nullable(),
  siteOrSocial: z.string().nullable(),
  message: z.string().nullable(),
  consentAt: isoDateTimeSchema,
  notes: z.string().nullable(),
  reviewedBy: z.object({ id: uuidSchema, fullName: z.string() }).nullable(),
  updatedAt: isoDateTimeSchema,
  /** Inmobiliaria creada al aprobar (si se aprobó desde la consola). */
  tenant: platformTenantRefSchema.nullable(),
})
export type PartnerRequestDetail = z.infer<typeof partnerRequestDetailSchema>

/** `approved` solo se alcanza con "Aprobar y crear inmobiliaria" (crea el tenant). */
export const PLATFORM_MANUAL_REQUEST_STATUSES = ['new', 'contacted', 'rejected'] as const

export const partnerRequestUpdateSchema = z
  .object({
    status: z.enum(PLATFORM_MANUAL_REQUEST_STATUSES).optional(),
    /** Notas internas de la plataforma (nunca las ve la inmobiliaria). `''` → sin notas. */
    notes: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z.string().trim().max(5000, 'Máximo 5000 caracteres').nullable().optional(),
    ),
  })
  .refine((v) => v.status !== undefined || v.notes !== undefined, 'Nada que actualizar')
export type PartnerRequestUpdateInput = z.infer<typeof partnerRequestUpdateSchema>

export const partnerRequestApproveSchema = z.object({
  tenantName: z.string().trim().min(2, 'Mínimo 2 caracteres').max(120),
  slug: slugSchema,
  city: z.string().trim().min(2, 'Escribe la ciudad').max(120),
  /** ¿Sus inmuebles salen en el portal desde ya? (si no, se publican después desde la consola). */
  portalEnabled: z.boolean(),
  adminFullName: z.string().trim().min(2, 'Mínimo 2 caracteres').max(120),
  adminEmail: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, 'Correo demasiado largo')
    .pipe(z.email('Correo inválido')),
  /**
   * Número de contacto PÚBLICO de la inmobiliaria (obligatorio): sin él no se publica en el
   * portal. Es su WhatsApp (`contactIsWhatsapp`) o, si no tiene WhatsApp, su teléfono de llamadas.
   */
  contactNumber: phoneE164Schema,
  contactIsWhatsapp: z.boolean().default(true),
  adminPhone: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    phoneE164Schema.nullable().optional(),
  ),
})
export type PartnerRequestApproveInput = z.infer<typeof partnerRequestApproveSchema>

/** Invitación del administrador: `inviteUrl` solo si el correo no se pudo enviar. */
export const platformInvitationSchema = z.object({
  email: z.string(),
  emailSent: z.boolean(),
  inviteUrl: z.string().nullable(),
})
export type PlatformInvitation = z.infer<typeof platformInvitationSchema>

// --- Inmobiliarias --------------------------------------------------------------------------

export const platformTenantListQuerySchema = paginationQuerySchema.extend({
  status: tenantStatusSchema.optional(),
  q: searchSchema,
})
export type PlatformTenantListQuery = z.infer<typeof platformTenantListQuerySchema>

export const platformTenantCountsSchema = z.object({
  properties: z.number().int().nonnegative(),
  activeProperties: z.number().int().nonnegative(),
  leads: z.number().int().nonnegative(),
  users: z.number().int().nonnegative(),
})

export const platformTenantSummarySchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  city: z.string().nullable(),
  logoUrl: z.string().nullable(),
  status: tenantStatusSchema,
  /** Decisión de la PLATAFORMA: ¿sus inmuebles se publican? (la inmobiliaria no la cambia). */
  portalEnabled: z.boolean(),
  /** Interruptor propio de la inmobiliaria (`public_settings.catalog_enabled`), solo lectura aquí. */
  tenantCatalogEnabled: z.boolean(),
  /** Resultado: activa + publicada por la plataforma + catálogo propio encendido. */
  visibleInPortal: z.boolean(),
  suspendedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  counts: platformTenantCountsSchema,
})
export type PlatformTenantSummary = z.infer<typeof platformTenantSummarySchema>

export const platformTenantAdminSchema = z.object({
  id: uuidSchema,
  fullName: z.string(),
  email: z.string(),
  /** Foto del usuario del equipo; null si no tiene. */
  avatarUrl: z.string().nullable().default(null),
  status: z.enum(['active', 'invited', 'inactive']),
})

export const platformTenantDetailSchema = platformTenantSummarySchema.extend({
  suspendedReason: z.string().nullable(),
  /** límite de números de WhatsApp vigentes y cuántos usa (no archivados). Aditivo. */
  whatsappNumbers: z
    .object({
      limit: z.number().int().positive(),
      used: z.number().int().nonnegative(),
    })
    .optional(),
  admins: z.array(platformTenantAdminSchema),
  publicCatalogUrl: z.string(),
})
export type PlatformTenantDetail = z.infer<typeof platformTenantDetailSchema>

export const platformTenantUpdateSchema = z
  .object({
    portalEnabled: z.boolean().optional(),
    /**
     * números de WhatsApp (bandejas) vigentes que puede tener (por defecto 1). Decisión de
     * la plataforma; en el futuro dependerá del plan (sin precios ni planes inventados).
     */
    whatsappNumbersLimit: z.number().int().min(1).max(50).optional(),
  })
  .refine(
    (v) => v.portalEnabled !== undefined || v.whatsappNumbersLimit !== undefined,
    'Nada que actualizar',
  )
export type PlatformTenantUpdateInput = z.infer<typeof platformTenantUpdateSchema>

export const platformTenantSuspendSchema = z.object({
  /** Motivo interno (queda en la auditoría; la inmobiliaria ve un aviso genérico). */
  reason: z.string().trim().min(3, 'Escribe el motivo').max(500),
})
export type PlatformTenantSuspendInput = z.infer<typeof platformTenantSuspendSchema>

export const partnerRequestApproveResultSchema = z.object({
  request: partnerRequestDetailSchema,
  tenant: platformTenantDetailSchema,
  invitation: platformInvitationSchema,
})
export type PartnerRequestApproveResult = z.infer<typeof partnerRequestApproveResultSchema>

// --- Auditoría ------------------------------------------------------------------------------

export const platformAuditQuerySchema = paginationQuerySchema.extend({
  tenantId: uuidSchema.optional(),
  /** Acción exacta o prefijo terminado en punto (`tenant.`). */
  action: z.string().trim().min(1).max(80).optional(),
})
export type PlatformAuditQuery = z.infer<typeof platformAuditQuerySchema>

export const platformAuditEntrySchema = z.object({
  id: uuidSchema,
  action: z.string(),
  entity: z.string(),
  entityId: z.string().nullable(),
  tenant: z.object({ id: uuidSchema, name: z.string() }).nullable(),
  /** Solicitud afectada (acciones `partner_request.*`). */
  request: z.object({ id: uuidSchema, companyName: z.string() }).nullable(),
  actor: z
    .object({
      id: uuidSchema,
      fullName: z.string(),
      avatarUrl: z.string().nullable().default(null),
    })
    .nullable(),
  diff: z.record(z.string(), z.unknown()).nullable(),
  createdAt: isoDateTimeSchema,
})
export type PlatformAuditEntry = z.infer<typeof platformAuditEntrySchema>
