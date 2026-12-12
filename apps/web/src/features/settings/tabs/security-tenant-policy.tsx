import {
  type MfaPlatformMinimum,
  type MfaPolicy,
  mfaRequiredForRole,
  type SecurityOverview,
} from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, ShieldCheck, UserRound, Users } from 'lucide-react'
import { useId } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { securityOverviewQuery } from '@/features/auth/security-queries'
import { isApiError } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { InlineNotice, SettingsSection } from '../components/settings-section'
import { errorMessage } from '../form-utils'
import { tenantQuery } from '../queries'
import { useUpdateTenant } from '../use-tenant-mutations'

const OPTIONS: {
  value: MfaPolicy
  label: string
  description: string
  icon: typeof Users
}[] = [
  {
    value: 'none',
    label: 'Opcional',
    description: 'Cada persona decide si la activa.',
    icon: UserRound,
  },
  {
    value: 'admins',
    label: 'Administradores',
    description: 'Obligatoria para quienes administran la inmobiliaria.',
    icon: ShieldCheck,
  },
  {
    value: 'all',
    label: 'Todo el equipo',
    description: 'Obligatoria para administradores, asesores y lectores.',
    icon: Users,
  },
]

/** La opción no baja del mínimo de la plataforma (`none` con mínimo `admins` = administradores). */
export function effectivePolicy(policy: MfaPolicy, minimum: MfaPlatformMinimum): MfaPolicy {
  return policy === 'none' && minimum === 'admins' ? 'admins' : policy
}

/** Configuración › Equipo y roles: la política con el estado de la 2FA de quien la cambia. */
export function TeamMfaPolicy() {
  const overview = useQuery(securityOverviewQuery)
  return <TenantMfaPolicySection overview={overview.data} />
}

/**
 * Configuración › Equipo y roles › "Política de la inmobiliaria" (solo administradores):
 * 2FA obligatoria por inmobiliaria. La API aplica la misma regla (`mfaRequiredForRole` de
 * contracts) en la sesión, `/v1/*` (403 MFA_SETUP_REQUIRED) y al desactivar la 2FA.
 */
export function TenantMfaPolicySection({ overview }: { overview: SecurityOverview | undefined }) {
  const tenant = useQuery(tenantQuery)
  const qc = useQueryClient()
  const update = useUpdateTenant({ silentError: true })
  const groupId = useId()

  if (!tenant.data || !overview) {
    return (
      <SettingsSection
        title="Política de la inmobiliaria"
        description="Exige la verificación en dos pasos a tu equipo."
      >
        <Skeleton className="h-28 w-full" />
      </SettingsSection>
    )
  }

  const minimum = overview.mfaPlatformMinimum
  const stored = tenant.data.settings.mfa_required_for
  const pending = update.isPending ? update.variables?.settings?.mfa_required_for : undefined
  const current = effectivePolicy(pending ?? stored, minimum)
  const ownMissing = !overview.twoFactorEnabled

  const choose = (value: MfaPolicy) => {
    if (value === current || update.isPending) return
    update.mutate(
      { settings: { mfa_required_for: value } },
      {
        onSuccess: () => {
          // La sesión (mfaRequired/mfaSetupRequired) y el resumen dependen de la política.
          void qc.invalidateQueries({ queryKey: queryKeys.session })
          void qc.invalidateQueries({ queryKey: queryKeys.accountSecurity.all })
          toast.success(
            value === 'none'
              ? 'La verificación en dos pasos ya no es obligatoria'
              : `Verificación en dos pasos obligatoria para ${value === 'all' ? 'todo el equipo' : 'administradores'}`,
            value === 'none'
              ? undefined
              : {
                  description:
                    'Quien aún no la tenga deberá configurarla en su próximo uso del panel.',
                },
          )
        },
        onError: (e) =>
          toast.error(
            isApiError(e) && e.code === 'VALIDATION_ERROR'
              ? e.message
              : errorMessage(e, 'No se pudo guardar la política'),
          ),
      },
    )
  }

  return (
    <SettingsSection
      title={
        <span className="flex items-center gap-2">
          <Building2 className="size-4.5 text-primary" aria-hidden="true" />
          Política de la inmobiliaria
        </span>
      }
      description={`Exige la verificación en dos pasos a tu equipo en ${tenant.data.name}. Quien no la tenga deberá configurarla antes de seguir usando el panel.`}
    >
      <fieldset className="grid gap-3 sm:grid-cols-3" disabled={update.isPending}>
        <legend className="sr-only">Verificación en dos pasos obligatoria para</legend>
        {OPTIONS.map((o) => {
          const selected = o.value === current
          const belowMinimum = o.value === 'none' && minimum === 'admins'
          // Exigirla a tu propio rol sin tenerla te bloquearía en el acto (la API lo rechaza).
          const needsOwn = ownMissing && mfaRequiredForRole('admin', o.value, 'none') && !selected
          const disabled = belowMinimum || needsOwn
          const Icon = o.icon
          const inputId = `${groupId}-${o.value}`
          return (
            <label
              key={o.value}
              htmlFor={inputId}
              className={cn(
                // Móvil: fila compacta (icono · texto · radio). Desde sm: tarjeta en columna.
                'relative flex h-full cursor-pointer items-center gap-3 rounded-xl border bg-card p-3.5 text-left transition-[border-color,background-color,box-shadow] duration-200 sm:flex-col sm:items-start sm:gap-2 sm:p-4',
                'has-focus-visible:ring-[3px] has-focus-visible:ring-ring/40',
                selected
                  ? 'border-primary bg-primary/6 shadow-xs ring-1 ring-primary/30'
                  : 'hover:border-foreground/25 hover:bg-accent/40',
                disabled &&
                  !selected &&
                  'cursor-not-allowed opacity-55 hover:border-border hover:bg-card',
              )}
            >
              <input
                id={inputId}
                type="radio"
                name={`${groupId}-mfa-policy`}
                value={o.value}
                checked={selected}
                disabled={disabled}
                onChange={() => choose(o.value)}
                className="sr-only"
              />
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-lg',
                  selected
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="grid min-w-0 flex-1 gap-0.5 sm:gap-1">
                <span className="font-medium text-sm">{o.label}</span>
                <span className="text-muted-foreground text-xs leading-relaxed">
                  {belowMinimum ? 'La plataforma exige al menos administradores.' : o.description}
                </span>
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-4 shrink-0 items-center justify-center rounded-full border sm:absolute sm:top-6 sm:right-4',
                  selected ? 'border-primary' : 'border-muted-foreground/40',
                )}
              >
                {selected && <span className="size-2 rounded-full bg-primary" />}
              </span>
            </label>
          )
        })}
      </fieldset>
      {ownMissing && (
        <InlineNotice tone="warning" icon={<ShieldCheck />} className="mt-4">
          Para exigirla, primero activa tu propia verificación en dos pasos (sección de arriba).
        </InlineNotice>
      )}
    </SettingsSection>
  )
}
