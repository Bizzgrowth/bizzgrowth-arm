import { zodResolver } from '@hookform/resolvers/zod'
import type { AuthSession } from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowRight, Mail } from 'lucide-react'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { safeRedirect } from '@/lib/safe-redirect'
import { toast } from '@/lib/toast'
import { type AuthErrorLike, authClient, authErrorMessage } from '../auth-client'
import { type LoginFormValues, loginFormSchema } from '../schemas'
import { sessionQueryOptions } from '../session'
import { useCapsLock } from '../use-caps-lock'
import { useShake } from '../use-shake'
import { CapsLockHint } from './caps-lock-hint'
import { FormAlert } from './form-alert'
import { TwoFactorStep } from './two-factor-step'

/**
 * Inicio de sesión (ASVS V6): un solo mensaje para cualquier fallo (no revela si el correo
 * existe), aviso de bloqueo con el tiempo de espera que indica la API, Bloq Mayús, mostrar/
 * ocultar contraseña, botón bloqueado durante el envío y segundo paso (2FA) si la cuenta lo
 * tiene activo.
 */
export function LoginForm({ redirectTo }: { redirectTo?: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [scope, shake] = useShake()
  const [failure, setFailure] = useState<AuthErrorLike | null>(null)
  const [mfa, setMfa] = useState(false)
  const caps = useCapsLock()
  const form = useForm<z.input<typeof loginFormSchema>, unknown, LoginFormValues>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: { email: '', password: '', rememberMe: true },
    mode: 'onTouched',
  })
  const { errors, isSubmitting } = form.formState
  const passwordField = form.register('password')

  /** Sesión ya creada (con o sin 2FA): se lee y se entra. */
  async function finish() {
    const session = (await queryClient
      .fetchQuery({ ...sessionQueryOptions, staleTime: 0 })
      .catch(() => null)) as AuthSession | null
    if (!session) {
      shake()
      setFailure({ code: 'SESSION', message: 'No se pudo iniciar la sesión. Intenta de nuevo' })
      return
    }
    toast.success(`¡Hola, ${session.user.name.split(' ')[0]}!`)
    if (session.session.mfaSetupRequired) {
      await navigate({ to: '/security-setup', replace: true })
      return
    }
    await navigate({ href: safeRedirect(redirectTo) ?? '/dashboard', replace: true })
  }

  const onSubmit = form.handleSubmit(
    async (values) => {
      setFailure(null)
      const { data, error } = await authClient.signIn.email({
        email: values.email,
        password: values.password,
        rememberMe: values.rememberMe,
      })
      if (error) {
        shake()
        form.resetField('password')
        setFailure(error)
        return
      }
      if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setMfa(true)
        return
      }
      await finish()
    },
    () => shake(),
  )

  if (mfa) {
    return (
      <TwoFactorStep
        onVerified={finish}
        onRestart={() => {
          setMfa(false)
          form.resetField('password')
        }}
      />
    )
  }

  const locked = failure?.code === 'TOO_MANY_ATTEMPTS' || failure?.status === 429

  return (
    <form ref={scope} onSubmit={onSubmit} noValidate className="grid gap-5">
      {failure ? (
        <FormAlert title={authErrorMessage(failure)}>
          {locked ? (
            <>
              ¿No recuerdas la contraseña?{' '}
              <Link to="/forgot-password" className="font-medium text-primary hover:underline">
                Restablécela
              </Link>{' '}
              y el bloqueo se levanta.
            </>
          ) : failure.code === 'INVALID_EMAIL_OR_PASSWORD' ? (
            'Revisa los datos. Si acabas de crear tu cuenta, primero confirma tu correo con el enlace que te enviamos.'
          ) : null}
        </FormAlert>
      ) : null}
      <FormField label="Correo electrónico" error={errors.email?.message}>
        <Input
          type="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="tu@inmobiliaria.co"
          leading={<Mail />}
          className="h-11"
          {...form.register('email')}
        />
      </FormField>
      <FormField
        label="Contraseña"
        error={errors.password?.message}
        labelAside={
          <Link
            to="/forgot-password"
            className="font-medium text-primary text-xs underline-offset-4 hover:underline"
          >
            ¿Olvidaste tu contraseña?
          </Link>
        }
      >
        <PasswordInput
          autoComplete="current-password"
          placeholder="••••••••"
          className="h-11"
          {...passwordField}
          onKeyDown={caps.onKey}
          onKeyUp={caps.onKey}
          onBlur={(e) => {
            caps.reset()
            void passwordField.onBlur(e)
          }}
        />
      </FormField>
      <CapsLockHint active={caps.capsLock} />
      <Controller
        control={form.control}
        name="rememberMe"
        render={({ field }) => (
          <div className="flex items-center gap-2.5">
            <Checkbox
              id="rememberMe"
              checked={field.value}
              onCheckedChange={(v) => field.onChange(v === true)}
            />
            <Label htmlFor="rememberMe" className="font-normal text-muted-foreground">
              Mantener la sesión iniciada en este dispositivo
            </Label>
          </div>
        )}
      />
      <Button
        type="submit"
        size="lg"
        loading={isSubmitting}
        disabled={isSubmitting}
        className="group mt-1 w-full"
      >
        {isSubmitting ? 'Ingresando…' : 'Iniciar sesión'}
        {!isSubmitting && (
          <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />
        )}
      </Button>
    </form>
  )
}
