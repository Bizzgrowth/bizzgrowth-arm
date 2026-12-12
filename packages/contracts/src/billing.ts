import { z } from 'zod'
import { isoDateTimeSchema } from './common'
import { SUBSCRIPTION_STATUSES, type TenantPlan } from './enums'

/*
 * Facturación (Stripe).
 *   GET  /v1/billing/plans            → { items: Plan[] } (catálogo público para la web)
 *   GET  /v1/billing                  → BillingOverview (plan, suscripción, uso y límites)
 *   POST /v1/billing/checkout         CheckoutInput → { url }   (admin, `billing:manage`; 503 si Stripe no está configurado)
 *   POST /v1/billing/portal           → { url }                 (admin; 404 si no hay cliente de Stripe)
 *   POST /webhooks/stripe             (firma `Stripe-Signature`; deduplicado por event.id)
 *
 * Catálogo DATA-DRIVEN: agregar un plan = una entrada en `PLAN_CATALOG` + su precio de Stripe
 * en la variable `STRIPE_PRICE_<ID>_MONTHLY` (p. ej. STRIPE_PRICE_ESENCIAL_MONTHLY) + el valor en
 * `TENANT_PLANS` (enums.ts, con migración del CHECK). Hoy existe UN solo plan: `esencial`.
 */

export const subscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUSES)

export const planLimitsSchema = z.object({
  /** null = ilimitado. Lo aplica también la BD (trigger `enforce_property_plan_limit`). */
  properties: z.number().int().nonnegative().nullable(),
  users: z.number().int().nonnegative().nullable(),
  leadsPerMonth: z.number().int().nonnegative().nullable(),
  /** Almacenamiento de multimedia y documentos (bytes). */
  storageBytes: z.number().int().nonnegative().nullable(),
  /** Peticiones de IA del panel por día (extracción, chat del dashboard, prompt, monitor). */
  aiRequestsPerDay: z.number().int().nonnegative().nullable(),
})
export type PlanLimits = z.infer<typeof planLimitsSchema>

export const planSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** COP por mes. */
  monthlyPrice: z.number().nonnegative(),
  /** Cargo único de instalación (0 = sin instalación). */
  setupPrice: z.number().nonnegative(),
  currency: z.literal('COP'),
  features: z.array(z.string()),
  limits: planLimitsSchema,
  highlighted: z.boolean(),
})
export type Plan = z.infer<typeof planSchema> & { id: TenantPlan }

export const PLAN_CATALOG: readonly Plan[] = [
  {
    id: 'esencial',
    name: 'Esencial',
    description: 'Todo lo que tu inmobiliaria necesita para automatizar su operación',
    monthlyPrice: 1_000_000,
    setupPrice: 0,
    currency: 'COP',
    features: [
      'Chatbot WhatsApp con IA',
      'Kanban de leads',
      'Calendario de citas',
      'Gestión de escalaciones',
      'Soporte por email',
    ],
    limits: {
      properties: null,
      users: 3,
      leadsPerMonth: 300,
      storageBytes: 50 * 1024 ** 3,
      aiRequestsPerDay: 300,
    },
    highlighted: true,
  },
]

export const DEFAULT_PLAN_ID: TenantPlan = 'esencial'

/** Plan del catálogo; si el valor guardado no está en el catálogo (p. ej. 'premium' heredado) → por defecto. */
export function getPlan(id: string | null | undefined): Plan {
  const found = PLAN_CATALOG.find((p) => p.id === id)
  if (found) return found
  const fallback = PLAN_CATALOG.find((p) => p.id === DEFAULT_PLAN_ID)
  if (!fallback) throw new Error('Catálogo de planes sin plan por defecto')
  return fallback
}

export function isCatalogPlan(id: string | null | undefined): boolean {
  return PLAN_CATALOG.some((p) => p.id === id)
}

export type PlanResource = keyof PlanLimits

const RESOURCE_LABELS: Record<PlanResource, string> = {
  properties: 'propiedades',
  users: 'usuarios',
  leadsPerMonth: 'leads este mes',
  storageBytes: 'almacenamiento',
  aiRequestsPerDay: 'consultas de IA de hoy',
}

/** Formato legible de bytes (`1,5 GB`). */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`
}

/**
 * Verifica una cuota por CANTIDAD a añadir (almacenamiento): `allowed` false si
 * `current + adding > limit` (null = ilimitado).
 */
export function checkPlanQuota(
  planId: string | null | undefined,
  resource: 'storageBytes',
  current: number,
  adding: number,
): { allowed: boolean; current: number; limit: number | null; message: string | null } {
  const limit = getPlan(planId).limits[resource]
  if (limit === null || current + adding <= limit) {
    return { allowed: true, current, limit, message: null }
  }
  return {
    allowed: false,
    current,
    limit,
    message: `Sin espacio en tu plan: usas ${formatBytes(current)} de ${formatBytes(limit)} y el archivo ocupa ${formatBytes(adding)}. Libera espacio o actualiza tu plan.`,
  }
}

/** Verifica un límite: `allowed` false si `current >= limit` (null = ilimitado). */
export function checkPlanLimit(
  planId: string | null | undefined,
  resource: PlanResource,
  current: number,
): { allowed: boolean; current: number; limit: number | null; message: string | null } {
  const limit = getPlan(planId).limits[resource]
  if (limit === null || current < limit) return { allowed: true, current, limit, message: null }
  return {
    allowed: false,
    current,
    limit,
    message: `Límite de ${RESOURCE_LABELS[resource]} alcanzado (${current}/${limit}). Actualiza tu plan para crear más.`,
  }
}

/*
 * Leads del bot por encima del límite mensual: NO se
 * bloquean (perder un cliente es peor); se marcan `overPlan`, cuentan en el uso del mes y se
 * avisa al administrador por correo UNA vez por mes y umbral. Las altas manuales siguen con 402.
 */

/** Umbrales (% del límite mensual de leads) que disparan un aviso al administrador. */
export const LEAD_QUOTA_ALERT_THRESHOLDS = [80, 100, 150, 200] as const
export type LeadQuotaAlertThreshold = (typeof LEAD_QUOTA_ALERT_THRESHOLDS)[number]

/** Mayor umbral alcanzado con `count` leads en el mes (null = ninguno o plan ilimitado). */
export function leadQuotaAlertLevel(
  count: number,
  limit: number | null,
): LeadQuotaAlertThreshold | null {
  if (limit === null || limit <= 0) return null
  let level: LeadQuotaAlertThreshold | null = null
  for (const t of LEAD_QUOTA_ALERT_THRESHOLDS) if (count * 100 >= t * limit) level = t
  return level
}

/** ¿Un lead nuevo (el número `count` del mes) queda por encima del límite? */
export function isOverLeadLimit(count: number, limit: number | null): boolean {
  return limit !== null && count > limit
}

/** Formato de moneda colombiana (`$ 1.000.000`). */
export function formatCOP(amount: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount)
}

export const subscriptionSchema = z.object({
  plan: z.string(),
  status: subscriptionStatusSchema,
  currentPeriodStart: isoDateTimeSchema.nullable(),
  currentPeriodEnd: isoDateTimeSchema.nullable(),
  cancelAtPeriodEnd: z.boolean(),
  canceledAt: isoDateTimeSchema.nullable(),
  trialEnd: isoDateTimeSchema.nullable(),
})
export type Subscription = z.infer<typeof subscriptionSchema>

export const billingOverviewSchema = z.object({
  plan: planSchema,
  subscription: subscriptionSchema.nullable(),
  usage: z.object({
    properties: z.number().int().nonnegative(),
    users: z.number().int().nonnegative(),
    /** Leads creados este mes (incluye los fuera de plan). */
    leadsThisMonth: z.number().int().nonnegative(),
    /** De ellos, los que creó el bot por encima del límite del plan (no se bloquean). */
    leadsOverPlanThisMonth: z.number().int().nonnegative().default(0),
    /** Bytes de multimedia y documentos guardados. */
    storageBytes: z.number().int().nonnegative(),
    /** Peticiones de IA del panel consumidas hoy. */
    aiRequestsToday: z.number().int().nonnegative(),
  }),
  /** Puede crear recursos (suscripción activa o en prueba). */
  canCreate: z.boolean(),
  /** Motivo en español cuando `canCreate` es false. */
  blockedReason: z.string().nullable(),
  /** Stripe configurado en el servidor (si no, la UI muestra "no configurado"). */
  stripeConfigured: z.boolean(),
  /**
   * Límites de plan activos (`PLAN_LIMITS_ENABLED`, por defecto false: alianza, sin planes).
   * Apagados, la UI no muestra medidores de cuota, avisos de leads fuera de plan ni banners de
   * suscripción; sin Stripe además oculta la sección Facturación.
   */
  planLimitsEnabled: z.boolean().default(false),
})
export type BillingOverview = z.infer<typeof billingOverviewSchema>

export const checkoutSchema = z.object({ planId: z.string().min(1, 'Plan no válido') })
export type CheckoutInput = z.infer<typeof checkoutSchema>

export const redirectUrlSchema = z.object({ url: z.url() })
export type RedirectUrl = z.infer<typeof redirectUrlSchema>
