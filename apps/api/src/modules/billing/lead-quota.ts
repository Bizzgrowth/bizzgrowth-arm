import {
  getPlan,
  isOverLeadLimit,
  type LeadSource,
  leadQuotaAlertLevel,
} from '@inmobiliaria/contracts'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { tenants } from '../../db/schema'
import { type DomainEventMap, emitDomainEvent } from '../../lib/domain-events'
import { lockAndCountMonthLeads } from '../leads/repo'
import { readSettings } from '../settings/mappers'
import { type AdminNoticeDeps, emailTenantAdmins } from './admin-notice'

/*
 * Leads del mes y límite del plan:
 *  - El BOT (WhatsApp / bot-gateway) NUNCA se bloquea: si el mes ya llegó al límite, el lead
 *    se crea con `over_plan = true`, cuenta en el uso y se avisa al administrador.
 *  - Las altas MANUALES (panel o API key) siguen respondiendo 402 `PLAN_LIMIT` (leads/service).
 *  - Aviso: correo a los admins UNA vez por mes y umbral (80 %, 100 %, 150 %, 200 %), por el
 *    outbox (`billing.lead_quota_alert`) y registrado con `record_usage_alert` (SECURITY
 *    DEFINER, tenant del contexto RLS). En la web, banner en Configuración → Facturación.
 * Todo dentro de la transacción del alta, con el candado mensual de leads del tenant
 * (`lockAndCountMonthLeads`): dos altas simultáneas no cuentan el mismo número.
 */

export interface MonthLeadUsage {
  /** Leads del mes ANTES del alta. */
  current: number
  limit: number | null
  timezone: string
}

/** Bloquea el contador mensual del tenant y devuelve el uso actual (dentro de la tx del alta). */
export async function lockMonthLeadUsage(
  tx: Tx,
  tenantId: string,
  planLimits: boolean,
): Promise<MonthLeadUsage> {
  // Límites apagados (por defecto): sin conteo ni candado; `limit: null` = nunca fuera de plan
  // ni avisos (el evento `lead.created` se sigue emitiendo para los webhooks).
  if (!planLimits) return { current: 0, limit: null, timezone: 'UTC' }
  const [t] = await tx
    .select({ plan: tenants.plan, settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
  const timezone = readSettings(t?.settings).timezone
  const current = await lockAndCountMonthLeads(tx, tenantId, timezone)
  return { current, limit: getPlan(t?.plan).limits.leadsPerMonth, timezone }
}

/** ¿El próximo lead del bot queda fuera de plan? */
export function nextLeadOverPlan(usage: MonthLeadUsage): boolean {
  return isOverLeadLimit(usage.current + 1, usage.limit)
}

/**
 * Tras insertar el lead: emite `lead.created` (webhooks) y, si el uso cruzó un umbral NUEVO
 * este mes, el aviso al administrador. `usage` es el de ANTES del alta.
 */
export async function afterLeadCreated(
  tx: Tx,
  tenantId: string,
  usage: MonthLeadUsage,
  lead: { id: string; source: LeadSource; overPlan: boolean },
): Promise<void> {
  await emitDomainEvent(tx, tenantId, 'lead.created', {
    leadId: lead.id,
    source: lead.source,
    overPlan: lead.overPlan,
  })
  const count = usage.current + 1
  const level = leadQuotaAlertLevel(count, usage.limit)
  if (level === null || usage.limit === null) return
  const rows = await tx.execute<{ period: string; fresh: boolean }>(sql`
    with p as (
      select (date_trunc('month', now() at time zone ${usage.timezone}))::date as period
    )
    select to_char(p.period, 'YYYY-MM-DD') as period,
           public.record_usage_alert('lead_quota_alert', p.period, ${level}::int) as fresh
    from p`)
  const row = rows[0]
  if (!row?.fresh) return
  await emitDomainEvent(tx, tenantId, 'billing.lead_quota_alert', {
    threshold: level,
    count,
    limit: usage.limit,
    period: row.period,
  })
}

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
]

function monthLabel(period: string): string {
  const [y, m] = period.split('-').map(Number)
  return `${MONTHS[(m ?? 1) - 1] ?? ''} de ${y ?? ''}`.trim()
}

/** Contenido del correo según el umbral (texto plano; la plantilla escapa todo). */
export function leadQuotaNotice(p: DomainEventMap['billing.lead_quota_alert'], tenantName: string) {
  const month = monthLabel(p.period)
  const usage = `${p.count} de ${p.limit} leads`
  const base = {
    cta: { label: 'Ver uso y facturación', path: '/settings?tab=billing' },
    outro: [
      'Los leads que llegan por WhatsApp nunca se pierden: se registran aunque superes el límite y quedan marcados como «fuera de plan».',
    ],
  }
  if (p.threshold < 100) {
    return {
      ...base,
      subject: `${tenantName}: llevas el ${p.threshold} % de los leads del mes`,
      title: `Vas en el ${p.threshold} % de tus leads de ${month}`,
      intro: [
        `Tu inmobiliaria ${tenantName} registró ${usage} incluidos en tu plan este mes.`,
        'Cuando llegues al límite, las altas manuales de leads se bloquearán hasta el próximo mes o hasta que amplíes tu plan.',
      ],
    }
  }
  if (p.threshold === 100) {
    return {
      ...base,
      subject: `${tenantName}: alcanzaste el límite de leads del mes`,
      title: `Alcanzaste el límite de leads de ${month}`,
      intro: [
        `${tenantName} llegó a ${usage} incluidos en tu plan.`,
        'Desde ahora los leads nuevos del Empleado IA se registran como «fuera de plan» y las altas manuales quedan bloqueadas. Amplía tu plan para seguir sin límites.',
      ],
    }
  }
  const over = Math.max(0, p.count - p.limit)
  return {
    ...base,
    subject: `${tenantName}: ${over} leads fuera de plan este mes`,
    title: `Ya superaste el ${p.threshold} % de tus leads de ${month}`,
    intro: [
      `${tenantName} lleva ${p.count} leads este mes (límite del plan: ${p.limit}); ${over} llegaron por encima del límite y están marcados como «fuera de plan».`,
      'Amplía tu plan para que estos leads queden dentro de lo contratado.',
    ],
  }
}

/** Manejador del outbox `billing.lead_quota_alert`: correo a los administradores. */
export async function sendLeadQuotaAlert(
  deps: AdminNoticeDeps,
  tenantId: string,
  p: DomainEventMap['billing.lead_quota_alert'],
): Promise<void> {
  await emailTenantAdmins(deps, tenantId, (name) => leadQuotaNotice(p, name))
}
