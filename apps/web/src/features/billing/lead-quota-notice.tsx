import { type BillingOverview, leadQuotaAlertLevel } from '@inmobiliaria/contracts'
import { Gauge, UserPlus } from 'lucide-react'
import { m } from 'motion/react'
import { formatInteger } from '@/components/shared/formatters'
import { cn } from '@/lib/utils'
import { slideUp } from '@/motion/presets'

/**
 * Aviso del uso de leads del mes. Los leads que llegan por WhatsApp NUNCA se bloquean:
 * por encima del límite se registran como «fuera de plan» y se cuentan aquí. Las altas manuales
 * sí se bloquean al llegar al límite. Sin aviso por debajo del 80 %.
 */
export function LeadQuotaNotice({ overview }: { overview: BillingOverview }) {
  const limit = overview.plan.limits.leadsPerMonth
  const used = overview.usage.leadsThisMonth
  const over = overview.usage.leadsOverPlanThisMonth
  const level = leadQuotaAlertLevel(used, limit)
  if (limit === null || (level === null && over === 0)) return null

  const reached = used >= limit
  const tone = over > 0 ? 'danger' : reached ? 'danger' : 'warning'
  let title: string
  let text: string
  if (over > 0) {
    title = `${formatInteger(over)} ${over === 1 ? 'lead llegó' : 'leads llegaron'} por encima de tu plan este mes`
    text = `Llevas ${formatInteger(used)} leads de ${formatInteger(limit)} incluidos. Los del Empleado IA se registraron igual (marcados «Fuera de plan») para que no pierdas ningún cliente; las altas manuales quedan bloqueadas hasta el próximo mes. Amplía tu plan para que queden incluidos.`
  } else if (reached) {
    title = 'Alcanzaste el límite de leads del mes'
    text = `Llevas ${formatInteger(used)} de ${formatInteger(limit)}. Los leads nuevos del Empleado IA se registrarán como «Fuera de plan» y las altas manuales quedan bloqueadas hasta el próximo mes.`
  } else {
    title = `Vas en el ${Math.floor((used / limit) * 100)} % de tus leads del mes`
    text = `Llevas ${formatInteger(used)} de ${formatInteger(limit)}. Al llegar al límite, los del Empleado IA se seguirán registrando (como «Fuera de plan») y las altas manuales se bloquearán.`
  }
  const Icon = over > 0 ? Gauge : UserPlus
  return (
    <m.div
      variants={slideUp}
      role={tone === 'danger' ? 'alert' : 'status'}
      data-testid="lead-quota-notice"
      className={cn(
        'flex items-start gap-3 rounded-2xl border p-4',
        tone === 'danger'
          ? 'border-destructive/30 bg-destructive/8'
          : 'border-warning/40 bg-warning/10',
      )}
    >
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-xl',
          tone === 'danger'
            ? 'bg-destructive/15 text-destructive'
            : 'bg-warning/25 text-warning-foreground dark:text-warning',
        )}
      >
        <Icon className="size-4.5" aria-hidden="true" />
      </span>
      <div className="grid min-w-0 gap-0.5">
        <p className="font-semibold">{title}</p>
        <p className="text-muted-foreground text-sm">{text}</p>
      </div>
    </m.div>
  )
}
