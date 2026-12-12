import { type BillingOverview, getPlan, type SubscriptionStatus } from '@inmobiliaria/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  Building2,
  Check,
  CreditCard,
  ExternalLink,
  HardDrive,
  PlugZap,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react'
import { m } from 'motion/react'
import { useState } from 'react'
import { formatDate, formatMoney } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { isApiError } from '@/lib/api-client'
import { SUBSCRIPTION_STATUS_LABELS } from '@/lib/labels'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { slideUp, staggerContainer } from '@/motion/presets'
import {
  billingOverviewQuery,
  isNotConfigured,
  openBillingPortal,
  redirectTo,
  startCheckout,
} from './api'
import { LeadQuotaNotice } from './lead-quota-notice'
import { UsageMeter } from './usage-meter'

const MB = 1024 ** 2

/** Etiquetas de estado de la suscripción (fuente única: `@/lib/labels`). */
export { SUBSCRIPTION_STATUS_LABELS }

const statusVariant: Record<SubscriptionStatus, 'success' | 'warning' | 'destructive' | 'soft'> = {
  trialing: 'soft',
  active: 'success',
  past_due: 'warning',
  canceled: 'destructive',
  incomplete: 'warning',
  incomplete_expired: 'destructive',
  unpaid: 'destructive',
  paused: 'warning',
}

function daysUntil(iso: string) {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000))
}

function NotConfiguredNotice() {
  return (
    <m.div
      variants={slideUp}
      role="status"
      className="flex items-start gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-4"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-warning/25 text-warning-foreground dark:text-warning">
        <PlugZap className="size-4.5" aria-hidden="true" />
      </span>
      <div className="grid gap-0.5">
        <p className="font-semibold">Facturación no configurada</p>
        <p className="text-muted-foreground text-sm">
          Los pagos en línea se activan cuando el administrador de la plataforma configure Stripe.
          Mientras tanto puedes seguir usando tu plan con normalidad.
        </p>
      </div>
    </m.div>
  )
}

function PlanCard({
  plan,
  overview,
  canManage,
  billingReady,
  onCheckout,
  onPortal,
  checkoutPending,
  portalPending,
  headingLevel,
}: {
  plan: BillingOverview['plan']
  overview: BillingOverview | null
  canManage: boolean
  billingReady: boolean
  onCheckout: () => void
  onPortal: () => void
  checkoutPending: boolean
  portalPending: boolean
  headingLevel: 'h2' | 'h3'
}) {
  const sub = overview?.subscription ?? null
  const hasPaidSubscription = sub !== null && sub.status !== 'trialing' && sub.status !== 'canceled'
  return (
    <m.div variants={slideUp}>
      <Card className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-20 size-64 rounded-full bg-gold/20 blur-3xl"
        />
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle as={headingLevel} className="text-xl">
              Plan {plan.name}
            </CardTitle>
            {plan.highlighted && (
              <Badge variant="gold">
                <Sparkles />
                Tu plan
              </Badge>
            )}
            {sub && (
              <Badge variant={statusVariant[sub.status]}>
                {SUBSCRIPTION_STATUS_LABELS[sub.status]}
              </Badge>
            )}
          </div>
          <CardDescription>{plan.description}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
          <div className="grid gap-5">
            <p className="flex items-baseline gap-1.5">
              <span className="font-bold font-display text-4xl tracking-tight">
                {formatMoney(plan.monthlyPrice)}
              </span>
              <span className="text-muted-foreground">/mes</span>
            </p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {plan.features.map((f) => (
                <li key={f} className="flex items-center gap-2 text-sm">
                  <span className="flex size-5 items-center justify-center rounded-full bg-success/15 text-success">
                    <Check className="size-3" aria-hidden="true" />
                  </span>
                  {f}
                </li>
              ))}
            </ul>
            {sub && (
              <div className="grid gap-1 text-muted-foreground text-sm">
                {sub.status === 'trialing' && sub.trialEnd && (
                  <p>
                    Tu periodo de prueba termina el{' '}
                    <strong className="text-foreground">{formatDate(sub.trialEnd)}</strong> (
                    {daysUntil(sub.trialEnd)} días).
                  </p>
                )}
                {sub.status !== 'trialing' && sub.currentPeriodEnd && (
                  <p>
                    {sub.cancelAtPeriodEnd ? 'Tu acceso termina el' : 'Próxima renovación:'}{' '}
                    <strong className="text-foreground">{formatDate(sub.currentPeriodEnd)}</strong>
                  </p>
                )}
                {sub.cancelAtPeriodEnd && (
                  <p className="text-warning-foreground dark:text-warning">
                    La suscripción se cancelará al final del periodo actual.
                  </p>
                )}
              </div>
            )}
          </div>
          {canManage && billingReady && (
            <div className="flex flex-col gap-2 sm:flex-row md:flex-col">
              {!hasPaidSubscription && (
                <Button size="lg" variant="gold" onClick={onCheckout} loading={checkoutPending}>
                  <CreditCard />
                  {sub?.status === 'trialing' ? 'Activar suscripción' : 'Suscribirme'}
                </Button>
              )}
              <Button size="lg" variant="outline" onClick={onPortal} loading={portalPending}>
                <ExternalLink />
                Portal de facturación
              </Button>
            </div>
          )}
          {!canManage && (
            <p className="text-muted-foreground text-xs md:max-w-48">
              Solo los administradores pueden gestionar la suscripción.
            </p>
          )}
        </CardContent>
      </Card>
    </m.div>
  )
}

/**
 * Facturación: plan, estado de la suscripción, consumo y accesos a Stripe. Vive dentro de
 * Configuración (`/settings?tab=billing`, `embedded`); `/billing` redirige allí.
 */
export function BillingPage({ embedded = false }: { embedded?: boolean } = {}) {
  const can = useContractPermission()
  const canManage = can('billing:manage')
  const overview = useQuery(billingOverviewQuery())
  const [stripeDown, setStripeDown] = useState(false)

  const checkout = useMutation({
    mutationFn: (planId: string) => startCheckout(planId),
    meta: { silentError: true },
    onSuccess: ({ url }) => redirectTo(url),
    onError: (e) => {
      if (isNotConfigured(e)) setStripeDown(true)
      else toast.error(e.message)
    },
  })
  const portal = useMutation({
    mutationFn: openBillingPortal,
    meta: { silentError: true },
    onSuccess: ({ url }) => redirectTo(url),
    onError: (e) => {
      if (isNotConfigured(e)) setStripeDown(true)
      else if (isApiError(e) && e.isNotFound)
        toast.info('Aún no tienes un cliente de facturación. Activa tu suscripción primero.')
      else toast.error(e.message)
    },
  })

  const overviewNotConfigured = overview.isError && isNotConfigured(overview.error)
  const data = overview.data ?? null
  const plan: BillingOverview['plan'] = data?.plan ?? getPlan(null)
  const notConfigured = overviewNotConfigured || stripeDown || data?.stripeConfigured === false
  // Límites de plan apagados (por defecto: alianza, sin planes): sin medidores de cuota, avisos
  // de leads fuera de plan ni banners de suscripción.
  const limits = data?.planLimitsEnabled === true
  // Dentro de Configuración la pestaña ya tiene su h2: los títulos de aquí bajan a h3.
  const sectionHeading = embedded ? 'h3' : 'h2'
  const UsageHeading = sectionHeading

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      {!embedded && (
        <PageHeader
          title="Facturación"
          description="Tu plan, el estado de la suscripción y el consumo del mes."
        />
      )}

      {overview.isError && !overviewNotConfigured ? (
        <Card>
          <QueryErrorState error={overview.error} onRetry={() => void overview.refetch()} />
        </Card>
      ) : (
        <m.div
          variants={staggerContainer(0.08)}
          initial="hidden"
          animate="visible"
          className="grid gap-6"
        >
          {notConfigured && <NotConfiguredNotice />}

          {limits && data?.blockedReason && !data.canCreate && (
            <m.div
              variants={slideUp}
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/8 p-4 text-sm"
            >
              <AlertTriangle className="mt-0.5 size-4.5 shrink-0 text-destructive" />
              <p>{data.blockedReason}</p>
            </m.div>
          )}

          {limits && data && <LeadQuotaNotice overview={data} />}

          {overview.isPending ? (
            <Skeleton className="h-72 rounded-2xl" />
          ) : (
            <PlanCard
              plan={plan}
              overview={data}
              canManage={canManage}
              billingReady={!notConfigured}
              onCheckout={() => checkout.mutate(plan.id)}
              onPortal={() => portal.mutate()}
              checkoutPending={checkout.isPending}
              portalPending={portal.isPending}
              headingLevel={sectionHeading}
            />
          )}

          {limits && (
            <m.section variants={slideUp} aria-labelledby="uso-titulo" className="grid gap-4">
              <UsageHeading id="uso-titulo" className="font-semibold text-lg">
                Consumo del plan
              </UsageHeading>
              <div className={cn('grid gap-4 md:grid-cols-3')}>
                {overview.isPending ? (
                  Array.from({ length: 5 }, (_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
                    <Skeleton key={i} className="h-36 rounded-2xl" />
                  ))
                ) : data ? (
                  <>
                    <UsageMeter
                      label="Propiedades"
                      icon={Building2}
                      used={data.usage.properties}
                      limit={plan.limits.properties}
                    />
                    <UsageMeter
                      label="Usuarios"
                      icon={Users}
                      used={data.usage.users}
                      limit={plan.limits.users}
                      unlimitedLabel="Ilimitados"
                    />
                    <UsageMeter
                      label="Leads este mes"
                      icon={UserPlus}
                      used={data.usage.leadsThisMonth}
                      limit={plan.limits.leadsPerMonth}
                      unlimitedLabel="Ilimitados"
                    />
                    <UsageMeter
                      label="Almacenamiento (MB)"
                      icon={HardDrive}
                      used={Math.round(data.usage.storageBytes / MB)}
                      limit={
                        plan.limits.storageBytes === null
                          ? null
                          : Math.round(plan.limits.storageBytes / MB)
                      }
                      unlimitedLabel="Ilimitado"
                    />
                    <UsageMeter
                      label="Consultas de IA hoy"
                      icon={Sparkles}
                      used={data.usage.aiRequestsToday}
                      limit={plan.limits.aiRequestsPerDay}
                    />
                  </>
                ) : (
                  <p className="text-muted-foreground text-sm md:col-span-3">
                    El consumo estará disponible cuando la facturación esté configurada.
                  </p>
                )}
              </div>
            </m.section>
          )}
        </m.div>
      )}
    </div>
  )
}
