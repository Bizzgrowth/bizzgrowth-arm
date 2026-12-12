import { zodResolver } from '@hookform/resolvers/zod'
import { AUTH_EVENT_LABELS, type AuthSessionItem, passwordSchema } from '@inmobiliaria/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { KeyRound, LogOut, Monitor, Smartphone } from 'lucide-react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/ui/form-field'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { authErrorMessage, authPost } from '@/features/auth/auth-client'
import { PasswordStrength } from '@/features/auth/components/password-strength'
import { TwoFactorSetup } from '@/features/auth/components/two-factor-setup'
import {
  securityOverviewQuery,
  useAccountEvents,
  useAccountSessions,
  useSecurityMutations,
} from '@/features/auth/security-queries'
import { useSession } from '@/features/auth/session'
import { SettingsSection } from '@/features/settings/components/settings-section'
import { ApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'

/**
 * Mi cuenta › Seguridad (ASVS V6/V7, ISO 27001 A.5.17/A.8.5): verificación en dos pasos,
 * contraseña, sesiones activas (cerrar una o todas las demás), avisos de inicio de sesión y
 * actividad reciente de la cuenta. La 2FA obligatoria de la inmobiliaria
 * afecta a todo el equipo: está en Configuración › Equipo y roles.
 */
export default function SecurityTab(_props: SectionProps) {
  const overview = useQuery(securityOverviewQuery)
  return (
    <div className="grid max-w-3xl gap-6">
      <SettingsSection
        title="Verificación en dos pasos"
        description="Protege tu cuenta con un código temporal además de la contraseña."
      >
        {overview.data ? (
          <TwoFactorSetup
            enabled={overview.data.twoFactorEnabled}
            required={overview.data.twoFactorRequired}
          />
        ) : (
          <Skeleton className="h-16 w-full" />
        )}
      </SettingsSection>
      <PasswordForm passwordChangedAt={overview.data?.passwordChangedAt ?? null} />
      <SessionsSection />
      <NotificationsSection />
      <ActivitySection />
    </div>
  )
}

const dateTime = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' })
const fmt = (iso: string) => dateTime.format(new Date(iso))

const passwordFormSchema = z
  .object({
    currentPassword: z.string().min(1, 'Escribe tu contraseña actual'),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, 'Confirma la nueva contraseña'),
    revokeOtherSessions: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.newPassword !== v.confirmPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: 'Las contraseñas no coinciden',
      })
    }
    if (v.currentPassword && v.newPassword === v.currentPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['newPassword'],
        message: 'La nueva contraseña debe ser distinta de la actual',
      })
    }
  })
type PasswordValues = z.infer<typeof passwordFormSchema>

/**
 * Cambio de contraseña con Better Auth (`POST /api/auth/change-password`): exige la actual; la
 * API aplica la política (12+, comunes/filtradas, datos personales) y avisa por correo.
 */
async function changePassword(v: PasswordValues) {
  const { error } = await authPost('/change-password', {
    currentPassword: v.currentPassword,
    newPassword: v.newPassword,
    revokeOtherSessions: v.revokeOtherSessions,
  })
  if (!error) return
  throw new ApiError(
    error.status ?? 0,
    error.code ?? `HTTP_${error.status}`,
    error.code === 'INVALID_PASSWORD'
      ? 'La contraseña actual no es correcta'
      : authErrorMessage(error),
  )
}

function PasswordForm({ passwordChangedAt }: { passwordChangedAt: string | null }) {
  const session = useSession()
  const form = useForm<PasswordValues>({
    resolver: zodResolver(passwordFormSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
      revokeOtherSessions: true,
    },
    mode: 'onTouched',
  })
  const { errors } = form.formState
  const newPassword = useWatch({ control: form.control, name: 'newPassword' }) ?? ''
  const { refresh } = useSecurityMutations()
  const change = useMutation({
    mutationFn: changePassword,
    meta: { silentError: true },
    onSuccess: () => {
      toast.success('Contraseña actualizada', {
        description: 'Te enviamos un correo de confirmación del cambio.',
      })
      form.reset()
      void refresh()
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'INVALID_PASSWORD') {
        form.setError('currentPassword', { message: e.message })
        return
      }
      if (
        e instanceof ApiError &&
        (e.code === 'PASSWORD_COMPROMISED' || e.code === 'PASSWORD_TOO_WEAK')
      ) {
        form.setError('newPassword', { message: e.message })
        return
      }
      toast.error(e.message)
    },
  })

  return (
    <SettingsSection
      title="Contraseña"
      description={
        passwordChangedAt
          ? `Último cambio: ${fmt(passwordChangedAt)} · Usa al menos 12 caracteres; una frase larga es lo más seguro.`
          : 'Usa al menos 12 caracteres; una frase larga es lo más seguro.'
      }
    >
      <form noValidate onSubmit={form.handleSubmit((v) => change.mutate(v))} className="grid gap-4">
        <FormField label="Contraseña actual" error={errors.currentPassword?.message}>
          <PasswordInput autoComplete="current-password" {...form.register('currentPassword')} />
        </FormField>
        <FormField label="Nueva contraseña" error={errors.newPassword?.message}>
          <PasswordInput autoComplete="new-password" {...form.register('newPassword')} />
        </FormField>
        <PasswordStrength
          password={newPassword}
          context={{
            email: session?.user.email,
            name: session?.user.name,
            tenantName: session?.tenant.name,
          }}
        />
        <FormField label="Confirmar nueva contraseña" error={errors.confirmPassword?.message}>
          <PasswordInput autoComplete="new-password" {...form.register('confirmPassword')} />
        </FormField>
        <Controller
          control={form.control}
          name="revokeOtherSessions"
          render={({ field }) => (
            <div className="flex items-center gap-2">
              <Checkbox
                id="revoke-sessions"
                checked={field.value}
                onCheckedChange={(c) => field.onChange(c === true)}
              />
              <Label htmlFor="revoke-sessions" className="font-normal">
                Cerrar sesión en mis otros dispositivos
              </Label>
            </div>
          )}
        />
        <div className="flex justify-end">
          <Button type="submit" loading={change.isPending} disabled={change.isPending}>
            <KeyRound />
            Cambiar contraseña
          </Button>
        </div>
      </form>
    </SettingsSection>
  )
}

function SessionRow({
  s,
  onRevoke,
  pending,
}: {
  s: AuthSessionItem
  onRevoke: () => void
  pending: boolean
}) {
  const Icon = s.device.mobile ? Smartphone : Monitor
  // La sesión actual no se cierra desde aquí (se sale con «Cerrar sesión»): sin entradas, sin menú.
  const entries = tidyEntries([
    !s.current && {
      type: 'item',
      id: 'revoke',
      icon: <LogOut />,
      label: 'Cerrar esta sesión',
      destructive: true,
      disabled: pending,
      onSelect: onRevoke,
    },
  ])
  return (
    <ActionContextMenu entries={entries}>
      <li className="flex flex-wrap items-center gap-3 py-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted">
          <Icon className="size-4.5 text-muted-foreground" aria-hidden="true" />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
            {s.device.label}
            {s.current ? <Badge variant="success">Esta sesión</Badge> : null}
          </p>
          <p className="text-muted-foreground text-xs">
            {s.ipAddress ? `IP ${s.ipAddress} · ` : ''}Activa {fmt(s.lastActiveAt)} · Inició{' '}
            {fmt(s.createdAt)}
          </p>
        </div>
        <RowActionsMenu entries={entries} label={`Acciones de la sesión ${s.device.label}`} />
      </li>
    </ActionContextMenu>
  )
}

function SessionsSection() {
  const sessions = useAccountSessions()
  const { revokeSession, revokeOthers } = useSecurityMutations()
  const items = sessions.data?.items ?? []
  const others = items.filter((s) => !s.current).length
  return (
    <SettingsSection
      title="Sesiones activas"
      description="Dispositivos donde tu cuenta está abierta. Cierra los que no reconozcas."
      actions={
        others > 0 ? (
          <Button
            variant="outline"
            size="sm"
            loading={revokeOthers.isPending}
            disabled={revokeOthers.isPending}
            onClick={() =>
              revokeOthers.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(
                    r.revoked === 1 ? 'Se cerró 1 sesión' : `Se cerraron ${r.revoked} sesiones`,
                  ),
              })
            }
          >
            <LogOut />
            Cerrar las demás
          </Button>
        ) : null
      }
    >
      {sessions.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <ul className="divide-y">
          {items.map((s) => (
            <SessionRow
              key={s.id}
              s={s}
              pending={revokeSession.isPending && revokeSession.variables === s.id}
              onRevoke={() =>
                revokeSession.mutate(s.id, { onSuccess: () => toast.success('Sesión cerrada') })
              }
            />
          ))}
        </ul>
      )}
    </SettingsSection>
  )
}

function NotificationsSection() {
  const overview = useQuery(securityOverviewQuery)
  const { updateSettings } = useSecurityMutations()
  const checked = overview.data?.notifyNewSignIn ?? true
  return (
    <SettingsSection
      title="Avisos de seguridad"
      description="Siempre te avisamos por correo si cambia tu contraseña o tu verificación en dos pasos."
    >
      <div className="flex items-center justify-between gap-4">
        <Label htmlFor="notify-new-sign-in" className="grid gap-0.5 font-normal">
          <span className="font-medium text-sm">Inicio de sesión desde un dispositivo nuevo</span>
          <span className="text-muted-foreground text-xs">
            Recibe un correo cuando alguien entra a tu cuenta desde un navegador o equipo que no
            habías usado.
          </span>
        </Label>
        <Switch
          id="notify-new-sign-in"
          checked={checked}
          disabled={!overview.data || updateSettings.isPending}
          onCheckedChange={(v) =>
            updateSettings.mutate(
              { notifyNewSignIn: v },
              { onSuccess: () => toast.success(v ? 'Avisos activados' : 'Avisos desactivados') },
            )
          }
        />
      </div>
    </SettingsSection>
  )
}

function ActivitySection() {
  const events = useAccountEvents()
  const items = events.data?.items ?? []
  return (
    <SettingsSection
      title="Actividad reciente"
      description="Últimos accesos y cambios de seguridad de tu cuenta."
    >
      {events.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground text-sm">Aún no hay actividad registrada.</p>
      ) : (
        <ul className="divide-y">
          {items.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5">
              <span className="text-sm">
                {AUTH_EVENT_LABELS[e.type]}
                {e.success ? null : (
                  <Badge variant="destructive" className="ml-2">
                    Fallido
                  </Badge>
                )}
              </span>
              <span className="text-muted-foreground text-xs">
                {e.device.label}
                {e.ipAddress ? ` · IP ${e.ipAddress}` : ''} · {fmt(e.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  )
}
