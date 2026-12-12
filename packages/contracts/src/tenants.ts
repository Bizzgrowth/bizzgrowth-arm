import { z } from 'zod'
import {
  DEFAULT_CURRENCY,
  DEFAULT_TIMEZONE,
  hasSomeKey,
  isoDateTimeSchema,
  NOTHING_TO_UPDATE_CHECK,
  normalizePhone,
  patchSchemaOf,
  strictDeep,
  timeHHMMSchema,
  timezoneSchema,
  uuidSchema,
} from './common'
import { TENANT_PLANS, type UserRole } from './enums'
import { imageCropSchema } from './images'
import { inboxMediaSettingsSchema } from './inbox-messages'
import { STAFF_NOTICE_KEYS, STAFF_NOTICE_MAX, unknownStaffNoticeVariables } from './staff-notices'
import { whatsappReceptionSettingsSchema } from './whatsapp-reception'

/*
 * Tenant (inmobiliaria) y su configuración.
 *   GET   /v1/tenant                 → Tenant (cualquier rol)
 *   PATCH /v1/tenant                 TenantUpdateInput → Tenant (admin, `settings:manage`)
 *   POST  /v1/tenant/logo            multipart `file` (jpg/png/webp/svg ≤ 2 MB) [+ `source`, `crop`] → TenantLogoResult
 *   DELETE /v1/tenant/logo           → Tenant (quita logo y original)
 *   POST  /v1/tenant/bot-prompt/generate  GenerateBotPromptInput → { botPrompt } (IA; 503 si no configurada)
 *
 * `settings` y `publicSettings` son documentos JSON (jsonb): conservan claves snake_case tal
 * como se guardan (la vista pública lee `public_settings->>'whatsapp_contact'`). PATCH los
 * FUSIONA con lo existente (no reemplaza el documento completo).
 */

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Mínimo 3 caracteres')
  .max(63, 'Máximo 63 caracteres')
  .regex(SLUG_RE, 'Solo minúsculas, números y guiones (sin guion al inicio ni al final)')

/** Convierte un nombre en slug (`Andina Propiedades` → `andina-propiedades`). */
export function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '')
  return base.length >= 3 ? base : `inmobiliaria-${base || 'nueva'}`.replace(/-+$/g, '')
}

/** Horario laboral del equipo (lo usa el bot para decir "te contactamos mañana", escalaciones). */
export const workingHoursSchema = z
  .object({
    start: timeHHMMSchema.default('08:00'),
    end: timeHHMMSchema.default('18:00'),
    /** Días laborales 0=domingo … 6=sábado (por defecto lunes a sábado). */
    days: z.array(z.number().int().min(0).max(6)).max(7).default([1, 2, 3, 4, 5, 6]),
  })
  .refine((v) => v.end > v.start, { message: 'La hora final debe ser posterior a la inicial' })
export type WorkingHours = z.infer<typeof workingHoursSchema>

/** Parche del horario (sin defaults); `end > start` se valida sobre el horario ya fusionado. */
export const workingHoursPatchSchema = patchSchemaOf(workingHoursSchema)

/** Avisos internos del tenant (correo / WhatsApp al equipo). */
export const notificationSettingsSchema = z.object({
  email_on_escalation: z.boolean().default(true),
  email_on_appointment: z.boolean().default(true),
  /** Teléfono E.164 que recibe avisos por WhatsApp (si no, el asesor asignado). */
  notify_phone: z
    .string()
    .nullable()
    .refine((v) => v === null || normalizePhone(v) === v, 'Teléfono inválido (E.164)')
    .default(null),
  /**
   * textos propios de los avisos internos de citas (Configuración › Notificaciones). Clave
   * ausente = el de siempre. Ver `staff-notices.ts` (variables y reglas de armado).
   */
  staff_texts: z
    .partialRecord(z.enum(STAFF_NOTICE_KEYS), z.string().trim().max(STAFF_NOTICE_MAX))
    .superRefine((texts, ctx) => {
      for (const key of STAFF_NOTICE_KEYS) {
        const text = texts[key]
        if (!text) continue
        const bad = unknownStaffNoticeVariables(key, text)
        if (bad.length > 0) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `Variable no reconocida: ${bad.map((b) => `{${b}}`).join(', ')}`,
          })
        }
      }
    })
    .default({}),
})
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>

/** Parche de `settings.notifications` (sin defaults: un aviso no pisa `notify_phone` ni los demás). */
export const notificationSettingsPatchSchema = patchSchemaOf(notificationSettingsSchema)

/**
 * Verificación en dos pasos obligatoria por inmobiliaria: `none` (opcional para todos),
 * `admins` (obligatoria para administradores) o `all` (para todo el equipo). La plataforma
 * puede imponer un mínimo (`AUTH_REQUIRE_MFA_FOR_ADMINS` → administradores siempre).
 */
export const MFA_POLICIES = ['none', 'admins', 'all'] as const
export const mfaPolicySchema = z.enum(MFA_POLICIES)
export type MfaPolicy = z.infer<typeof mfaPolicySchema>

/** Mínimo de la plataforma (variable global): `admins` si la exige a administradores. */
export type MfaPlatformMinimum = 'none' | 'admins'

/** ¿La política (de la inmobiliaria + mínimo de la plataforma) exige 2FA a este rol? */
export function mfaRequiredForRole(
  role: UserRole | null | undefined,
  tenantPolicy: MfaPolicy,
  platformMinimum: MfaPlatformMinimum,
): boolean {
  if (!role) return false
  if (tenantPolicy === 'all') return true
  return role === 'admin' && (tenantPolicy === 'admins' || platformMinimum === 'admins')
}

/** Documento `tenants.settings` (privado: solo miembros del tenant). */
export const tenantSettingsSchema = z.object({
  /** El bot responde por WhatsApp. */
  bot_enabled: z.boolean().default(true),
  /** Saludo inicial opcional del bot. */
  bot_greeting: z.string().trim().max(1000).nullable().default(null),
  working_hours: workingHoursSchema.default({
    start: '08:00',
    end: '18:00',
    days: [1, 2, 3, 4, 5, 6],
  }),
  /** Minutos sin respuesta humana antes de re-escalar (5–120). */
  escalation_timeout_minutes: z.number().int().min(5).max(120).default(30),
  default_currency: z.string().length(3).default(DEFAULT_CURRENCY),
  /** País ISO 3166-1 alfa-2. */
  country: z.string().length(2).default('CO'),
  timezone: timezoneSchema.default(DEFAULT_TIMEZONE),
  locale: z.string().default('es-CO'),
  notifications: notificationSettingsSchema.default({
    email_on_escalation: true,
    email_on_appointment: true,
    notify_phone: null,
    staff_texts: {},
  }),
  /** 2FA obligatoria en esta inmobiliaria (Configuración › Seguridad, solo admin). */
  mfa_required_for: mfaPolicySchema.default('none'),
  /** Bandeja (adjuntos, carga de fotos, eliminar para todos, grabación). */
  inbox: inboxMediaSettingsSchema.default({
    max_attachment_mb: 16,
    auto_load_images: true,
    delete_for_everyone: 'author_and_admins',
    max_recording_minutes: 15,
    deleted_content_visibility: 'team',
    hide_for_me: 'team',
    share_typing: true,
    assistant_typing: true,
    assistant_resume_max_hours: 24,
    stale_conversation_hours: 24,
    ai_media_understanding: true,
    ai_media_max_mb: 16,
    ai_audio_max_minutes: 5,
    ai_document_max_pages: 10,
    show_transcripts: true,
    ai_transcription_provider: 'own',
    show_groups: true,
    ai_reply_suggest_on_take: false,
    ai_reply_suggest_daily_limit: 200,
    voice_summary_min_seconds: 60,
    voice_summary_team: true,
    voice_summary_clients: false,
  }),
  /** vigilancia de recepción de las líneas por QR (Configuración › WhatsApp). */
  whatsapp_reception: whatsappReceptionSettingsSchema.default({
    enabled: true,
    threshold_minutes: 10,
    restart_wait_minutes: 5,
  }),
})
export type TenantSettings = z.infer<typeof tenantSettingsSchema>

/** Teléfono ya normalizado (E.164). La validación va en la cadena para sobrevivir a `removeDefault`. */
const e164Schema = z.string().refine((v) => normalizePhone(v) === v, 'Teléfono inválido (E.164)')

/** Documento `tenants.public_settings` (lo ve el catálogo público `/p/:slug`). */
export const publicSettingsSchema = z.object({
  /** Catálogo público activo. */
  catalog_enabled: z.boolean().default(true),
  /**
   * WhatsApp de contacto de la inmobiliaria (E.164). Contacto público OBLIGATORIO: este
   * número o `contact_phone`; sin ninguno válido la inmobiliaria no se publica en el portal.
   */
  whatsapp_contact: e164Schema.nullable().default(null),
  /** Teléfono de llamadas (E.164) para quien no tiene WhatsApp. */
  contact_phone: e164Schema.nullable().default(null),
  /**
   * mensaje prellenado del botón de WhatsApp de cada inmueble (lo edita el admin en
   * Configuración › General). Variables `{inmueble}`, `{codigo}`, `{enlace}`; null = el de
   * siempre (`PROPERTY_WHATSAPP_DEFAULT`). Ver `renderPropertyWhatsapp`.
   */
  whatsapp_message: z.string().trim().max(500).nullable().default(null),
  city: z.string().trim().max(120).nullable().default(null),
  headline: z.string().trim().max(160).nullable().default(null),
  description: z.string().trim().max(2000).nullable().default(null),
  /** Color principal `#RRGGBB`. */
  primary_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Color inválido (#RRGGBB)')
    .nullable()
    .default(null),
  show_prices: z.boolean().default(true),
  /**
   * aviso «Foto editada con IA» en la ficha pública sobre las fotos que el copiloto editó o
   * creó con IA (honestidad comercial). Apagado por defecto; lo activa el administrador.
   */
  ai_edited_notice: z.boolean().default(false),
  contact_email: z.email().nullable().default(null),
  address: z.string().trim().max(300).nullable().default(null),
  social: z
    .object({
      instagram: z.url().nullable().optional(),
      facebook: z.url().nullable().optional(),
      website: z.url().nullable().optional(),
    })
    .default({}),
})
export type PublicSettings = z.infer<typeof publicSettingsSchema>

/**
 * Parche de `publicSettings` (PATCH /v1/tenant): cada clave es opcional y SIN valor por defecto.
 * (`publicSettingsSchema.partial()` conserva los `default(...)` de Zod 4 y rellenaba las claves
 * ausentes con null/true: un parche de la ciudad borraba el contacto público.)
 */
export const publicSettingsPatchSchema = patchSchemaOf(publicSettingsSchema)

/** Canal del contacto público: WhatsApp (`wa.me`) o llamada (`tel:`). */
export const PUBLIC_CONTACT_CHANNELS = ['whatsapp', 'phone'] as const
export type PublicContactChannel = (typeof PUBLIC_CONTACT_CHANNELS)[number]

/**
 * Contacto público de una inmobiliaria: su WhatsApp si lo tiene y es válido; si no, su
 * teléfono. Sin número válido devuelve `null` (no se publica en el portal). Mismo criterio que
 * `tenant_has_public_contact` en la base de datos.
 */
export function publicContactOf(
  settings: { whatsapp_contact?: unknown; contact_phone?: unknown } | null | undefined,
): { phone: string; channel: PublicContactChannel } | null {
  const valid = (v: unknown): string | null =>
    typeof v === 'string' && normalizePhone(v) === v ? v : null
  const whatsapp = valid(settings?.whatsapp_contact)
  if (whatsapp) return { phone: whatsapp, channel: 'whatsapp' }
  const phone = valid(settings?.contact_phone)
  return phone ? { phone, channel: 'phone' } : null
}

export const tenantPlanSchema = z.enum(TENANT_PLANS)

export const tenantSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  logoUrl: z.string().nullable(),
  /** Original del logo (para reajustarlo con el editor) y encuadre aplicado. */
  logoSourceUrl: z.string().nullable(),
  logoCrop: imageCropSchema.nullable(),
  plan: tenantPlanSchema,
  botPrompt: z.string().nullable(),
  settings: tenantSettingsSchema,
  publicSettings: publicSettingsSchema,
  /** URL absoluta del catálogo público (`PUBLIC_APP_URL/p/<slug>`). */
  publicCatalogUrl: z.string(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type Tenant = z.infer<typeof tenantSchema>

/**
 * las instrucciones (`botPrompt`) y el saludo (`settings.bot_greeting`) del asistente ya NO
 * se editan con PATCH /v1/tenant: viven en el módulo Asistente (`/v1/assistant`, versionado y
 * solo admin). Enviarlos responde 400 con este mensaje en su campo (nunca se ignoran en silencio).
 */
export const ASSISTANT_FIELDS_MOVED_MESSAGE =
  'Las instrucciones y el saludo del Empleado IA se editan en el módulo Empleado IA'
const movedToAssistant = z.never(ASSISTANT_FIELDS_MOVED_MESSAGE).optional()

/**
 * PATCH /v1/tenant. `settings`/`publicSettings` se fusionan con lo guardado (claves parciales,
 * sin defaults); también `settings.notifications`, `settings.working_hours`,
 * `settings.whatsapp_reception` y `publicSettings.social`.
 * ESTRICTO en profundidad: una clave no declarada (también dentro de `settings` o
 * `publicSettings`) responde "Campo no reconocido", nunca "Nada que actualizar".
 */
export const tenantUpdateSchema = strictDeep(
  z.object({
    name: z.string().trim().min(2, 'Mínimo 2 caracteres').max(120).optional(),
    slug: slugSchema.optional(),
    logoUrl: z.string().max(2048).nullable().optional(),
    botPrompt: movedToAssistant,
    settings: z
      .object({
        bot_enabled: z.boolean(),
        bot_greeting: movedToAssistant,
        working_hours: workingHoursPatchSchema,
        escalation_timeout_minutes: z.number().int().min(5).max(120),
        default_currency: z.string().length(3),
        country: z.string().length(2),
        timezone: timezoneSchema,
        locale: z.string(),
        notifications: notificationSettingsPatchSchema,
        mfa_required_for: mfaPolicySchema,
        inbox: patchSchemaOf(inboxMediaSettingsSchema),
        whatsapp_reception: patchSchemaOf(whatsappReceptionSettingsSchema),
      })
      .partial()
      .optional(),
    publicSettings: publicSettingsPatchSchema.optional(),
  }),
).refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type TenantUpdateInput = z.infer<typeof tenantUpdateSchema>

/** Genera un `bot_prompt` a partir de una descripción libre del negocio (servicio de IA). */
export const generateBotPromptSchema = z.object({
  text: z.string().trim().min(30, 'Describe tu inmobiliaria en al menos 30 caracteres').max(10_000),
})
export type GenerateBotPromptInput = z.infer<typeof generateBotPromptSchema>

export const generateBotPromptResultSchema = z.object({ botPrompt: z.string() })

export const tenantLogoResultSchema = z.object({
  logoUrl: z.string(),
  logoSourceUrl: z.string().nullable(),
  logoCrop: imageCropSchema.nullable(),
})
export type TenantLogoResult = z.infer<typeof tenantLogoResultSchema>

export const LOGO_MAX_BYTES = 2 * 1024 * 1024
export const LOGO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'] as const

/*
 * Mensaje del botón de WhatsApp de un inmueble (portal y ficha pública). Lo arma el
 * navegador con la plantilla de la inmobiliaria. Sin emojis: `wa.me` los daña al redirigir (llegaban
 * como «�»), así que se quitan al armarlo y la pantalla lo avisa.
 */
export const PROPERTY_WHATSAPP_VARIABLES = ['inmueble', 'codigo', 'enlace'] as const
export const PROPERTY_WHATSAPP_DEFAULT =
  'Hola, me interesa este inmueble:\n{inmueble} ({codigo})\n{enlace}'

const EMOJI_RE = /\p{Extended_Pictographic}|\u{FE0F}|\u{200D}|\u{20E3}/gu

export function renderPropertyWhatsapp(
  template: string | null | undefined,
  p: { title: string; code: string | null; url: string },
): string {
  const tpl = template?.trim() || PROPERTY_WHATSAPP_DEFAULT
  return tpl
    .replace(/\{inmueble\}/g, p.title)
    .replace(/\{codigo\}/g, p.code ?? '')
    .replace(/\{enlace\}/g, p.url)
    .replace(EMOJI_RE, '')
    .replace(/\(\s*\)/g, '') // «({codigo})» sin código
    .split('\n')
    .map((l) => l.replace(/[ \t]{2,}/g, ' ').trim())
    .filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== ''))
    .join('\n')
    .trim()
}
