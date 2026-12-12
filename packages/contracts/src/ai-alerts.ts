import { z } from 'zod'
import { isoDateTimeSchema, normalizePhone, uuidSchema } from './common'

/*
 * AVISOS CUANDO LA IA FALLA. Si la IA no puede
 * responder (proveedores caídos, sin saldo, plazo vencido, sin configurar) al cliente NO se le
 * envía nada; el equipo recibe una nota corta con la lista de intentos fallidos, deduplicada (una
 * por inmobiliaria y tipo de falla cada `windowMinutes`, con el conteo de mensajes sin responder)
 * y otra cuando la IA vuelve a responder. TODO se gestiona desde el panel (nada en código):
 * destinos de la PLATAFORMA (superadministrador, consola › IA) y de cada INMOBILIARIA (su admin,
 * Configuración › Notificaciones); si hay de los dos, se avisa a ambos. El WhatsApp sale por el
 * número conectado de la inmobiliaria (vía Evolution); sin vía conectada, solo correo y monitor.
 *
 *   GET    /platform/ai/alerts                       → AiAlertsConfig
 *   PATCH  /platform/ai/alerts                       AiAlertsSettingsInput → AiAlertsConfig
 *   POST   /platform/ai/alerts/targets               AiAlertTargetInput → 201 AiAlertTarget
 *   PATCH  /platform/ai/alerts/targets/:id           AiAlertTargetUpdate → AiAlertTarget
 *   DELETE /platform/ai/alerts/targets/:id           → { deleted: true }
 *   POST   /platform/ai/alerts/targets/:id/test      AiAlertTestInput → AiAlertTestResult
 *   GET    /v1/tenant/ai-alerts                      → AiAlertsConfig (admin)
 *   POST   /v1/tenant/ai-alerts/targets              AiAlertTargetInput → 201 AiAlertTarget
 *   PATCH  /v1/tenant/ai-alerts/targets/:id          AiAlertTargetUpdate → AiAlertTarget
 *   DELETE /v1/tenant/ai-alerts/targets/:id          → { deleted: true }
 *   POST   /v1/tenant/ai-alerts/targets/:id/test     → AiAlertTestResult
 *   GET    /v1/tenant/ai-alerts/groups               → AiAlertGroups (grupos del número conectado)
 */

/** Minutos entre dos avisos del mismo tipo (valor por defecto; se edita en la consola). */
export const AI_ALERT_DEFAULT_WINDOW_MINUTES = 15
export const AI_ALERT_WINDOW_MIN = 5
export const AI_ALERT_WINDOW_MAX = 240
/** Destinos por dueño (plataforma o cada inmobiliaria). */
export const AI_ALERT_MAX_TARGETS = 20

/** Tipo de falla (clave de la deduplicación). */
export const AI_FAILURE_KINDS = [
  'rate_limit',
  'auth',
  'providers_down',
  'deadline',
  'not_configured',
  'unavailable',
] as const
export type AiFailureKind = (typeof AI_FAILURE_KINDS)[number]

/*
 * QUÉ AVISOS recibe cada destino. Los mismos destinos de la inmobiliaria sirven para:
 *   - `ai_failures`: la IA no pudo responder (los fallos generales);
 *   - `appointments`: citas (nueva, reprogramada, cancelada, el cliente dijo NO, recordatorios
 *     que no salieron, resultado de la visita);
 *   - `attention`: atención del equipo (el cliente pide una persona, escalaciones, el Empleado IA
 *     no respondió, consultas de disponibilidad, avisos que no se entregaron).
 * Si la inmobiliaria tiene destinos activos de un tema, los avisos de ese tema van SOLO a ellos (un
 * grupo de todo el equipo en vez del celular de un asesor); si no tiene, siguen yendo al asesor
 * asignado o al administrador como antes. Los destinos de la plataforma solo reciben fallas.
 */
export const AI_ALERT_TOPICS = [
  'appointments',
  'attention',
  'ai_failures',
  'infra',
  'copilot',
] as const
export const aiAlertTopicSchema = z.enum(AI_ALERT_TOPICS)
export type AiAlertTopic = z.infer<typeof aiAlertTopicSchema>
/**
 * `infra` = avisos DEL SERVIDOR (servicio caído, disco, memoria, respaldo, certificado,
 * recepción de WhatsApp; docs/seguridad/ALERTAS-SERVIDOR.md). Solo los destinos de la PLATAFORMA lo
 * reciben; una inmobiliaria no lo ve ni lo puede marcar.
 */
/**
 * `copilot` = en ese GRUPO el Empleado IA atiende al EQUIPO cuando lo mencionan o le
 * responden (solo a las personas autorizadas de Configuración › Notificaciones). No es un aviso:
 * nunca va marcado por defecto. solo en grupos; por chat directo cada persona autorizada le
 * escribe a la línea sin registrar su celular como destino (la API lo quita en celulares y correos).
 */
export const AI_ALERT_TENANT_TOPICS = [
  'appointments',
  'attention',
  'ai_failures',
  'copilot',
] as const
/** Lo que se marca por defecto al agregar un destino de la inmobiliaria (sin el copiloto). */
export const AI_ALERT_TENANT_DEFAULT_TOPICS = ['appointments', 'attention', 'ai_failures'] as const
export const AI_ALERT_PLATFORM_TOPICS = ['ai_failures', 'infra'] as const
export const AI_ALERT_TOPIC_LABELS: Record<AiAlertTopic, string> = {
  appointments: 'Citas',
  attention: 'Atención del equipo',
  ai_failures: 'Fallas de la IA',
  infra: 'Servidor',
  copilot: 'Copiloto del equipo',
}
export const AI_ALERT_TOPIC_HINTS: Record<AiAlertTopic, string> = {
  appointments:
    'Nueva, reprogramada o cancelada, el cliente dijo que no, recordatorios que no salieron',
  attention: 'El cliente pide una persona, escalaciones, el Empleado IA no respondió',
  ai_failures: 'La IA no pudo responder (sin saldo, caída) y cuando vuelve',
  infra:
    'Servicio caído, disco o memoria llenos, respaldo atrasado, certificado por vencer, WhatsApp sin recepción',
  copilot:
    'En este grupo responde cuando lo mencionan con @ o le responden: consultas, mejorar mensajes y editar apartamentos (solo personas autorizadas)',
}
const topicsSchema = z
  .array(aiAlertTopicSchema)
  .min(1, 'Elige al menos un tipo de aviso')
  .max(AI_ALERT_TOPICS.length)
  .transform((l) => AI_ALERT_TOPICS.filter((t) => l.includes(t)))

export const AI_ALERT_TARGET_KINDS = ['email', 'whatsapp', 'group'] as const
export const aiAlertTargetKindSchema = z.enum(AI_ALERT_TARGET_KINDS)
export type AiAlertTargetKind = z.infer<typeof aiAlertTargetKindSchema>

export const AI_ALERT_TARGET_KIND_LABELS: Record<AiAlertTargetKind, string> = {
  email: 'Correo',
  whatsapp: 'Celular (WhatsApp)',
  group: 'Grupo de WhatsApp',
}

/** Id de grupo de WhatsApp (`120363…@g.us`, o el formato antiguo `57300…-16…@g.us`). */
export const WHATSAPP_GROUP_ID_RE = /^\d{5,30}(-\d{5,20})?@g\.us$/
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/

/** Valor normalizado según el tipo (null = inválido): correo en minúsculas, celular E.164. */
export function normalizeAlertTarget(kind: AiAlertTargetKind, raw: string): string | null {
  const v = raw.trim()
  if (kind === 'email') return EMAIL_RE.test(v) && v.length <= 254 ? v.toLowerCase() : null
  if (kind === 'whatsapp') return normalizePhone(v)
  return WHATSAPP_GROUP_ID_RE.test(v) ? v : null
}

const INVALID_TARGET: Record<AiAlertTargetKind, string> = {
  email: 'Correo inválido',
  whatsapp: 'Celular inválido (usa +57 300 123 4567)',
  group: 'Id de grupo inválido (termina en @g.us)',
}

const labelSchema = z.string().trim().max(80).nullable()

export const aiAlertTargetInputSchema = z
  .strictObject({
    kind: aiAlertTargetKindSchema,
    value: z.string().trim().min(3).max(254),
    label: labelSchema.optional(),
    enabled: z.boolean().default(true),
    /**
     * Por defecto, los de la inmobiliaria. La API recorta a lo que cada dueño admite: la
     * plataforma solo `ai_failures` e `infra` (si no marca ninguno, `ai_failures`); la
     * inmobiliaria nunca `infra`.
     */
    topics: topicsSchema.default([...AI_ALERT_TENANT_DEFAULT_TOPICS]),
  })
  .transform((v, ctx) => {
    const value = normalizeAlertTarget(v.kind, v.value)
    if (!value) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: INVALID_TARGET[v.kind] })
      return z.NEVER
    }
    return { ...v, value, label: v.label || null }
  })
export type AiAlertTargetInput = z.input<typeof aiAlertTargetInputSchema>

/** Parche: el valor se valida contra el tipo guardado (en la API). */
export const aiAlertTargetUpdateSchema = z
  .strictObject({
    value: z.string().trim().min(3).max(254),
    label: labelSchema,
    enabled: z.boolean(),
    topics: topicsSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nada que actualizar')
export type AiAlertTargetUpdate = z.infer<typeof aiAlertTargetUpdateSchema>
export const aiAlertInvalidValueMessage = (kind: AiAlertTargetKind) => INVALID_TARGET[kind]

export const aiAlertTargetSchema = z.object({
  id: uuidSchema,
  kind: aiAlertTargetKindSchema,
  value: z.string(),
  label: z.string().nullable(),
  enabled: z.boolean(),
  topics: z.array(aiAlertTopicSchema),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type AiAlertTarget = z.infer<typeof aiAlertTargetSchema>

export const aiAlertsConfigSchema = z.object({
  targets: z.array(aiAlertTargetSchema),
  /** Minutos entre avisos del mismo tipo (lo edita el superadministrador). */
  windowMinutes: z.number().int(),
  /** ¿El servidor tiene correo (SMTP)? Si no, la UI dice «correo no configurado en el servidor». */
  emailConfigured: z.boolean(),
})
export type AiAlertsConfig = z.infer<typeof aiAlertsConfigSchema>

export const aiAlertsSettingsInputSchema = z.strictObject({
  windowMinutes: z.number().int().min(AI_ALERT_WINDOW_MIN).max(AI_ALERT_WINDOW_MAX),
})

export const aiAlertTestInputSchema = z.strictObject({
  /** Inmobiliaria cuyo número conectado envía el WhatsApp de prueba (destinos de la plataforma). */
  tenantId: z.uuid('Identificador inválido').nullable().default(null),
})

export const AI_ALERT_DELIVERY_STATUSES = [
  'sent',
  'failed',
  /** Correo: el servidor no tiene SMTP. */
  'not_configured',
  /** WhatsApp: no hay un número conectado por Evolution (o no se eligió inmobiliaria). */
  'no_channel',
  'disabled',
] as const
export type AiAlertDeliveryStatus = (typeof AI_ALERT_DELIVERY_STATUSES)[number]

export const aiAlertTestResultSchema = z.object({
  status: z.enum(AI_ALERT_DELIVERY_STATUSES),
})
export type AiAlertTestResult = z.infer<typeof aiAlertTestResultSchema>

export const aiAlertGroupsSchema = z.object({
  /** false = no hay número conectado por Evolution (o no permite listar): se pega el id. */
  available: z.boolean(),
  groups: z.array(z.object({ id: z.string(), name: z.string() })),
})
export type AiAlertGroups = z.infer<typeof aiAlertGroupsSchema>
