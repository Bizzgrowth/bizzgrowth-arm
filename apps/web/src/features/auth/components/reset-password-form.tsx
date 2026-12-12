import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate } from '@tanstack/react-router'
import { KeyRound } from 'lucide-react'
import { useId, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { PasswordInput } from '@/components/ui/password-input'
import { ConsentField } from '@/features/public/consent-field'
import { toast } from '@/lib/toast'
import { authClient, authErrorMessage } from '../auth-client'
import { type ResetPasswordFormValues, resetPasswordFormSchema } from '../schemas'
import { useShake } from '../use-shake'
import { PasswordStrength } from './password-strength'

/**
 * Nueva contraseña. Con `invite` (activar una cuenta invitada) exige además aceptar los
 * términos y la autorización de datos (casilla no marcada); la API guarda la evidencia.
 */
export function ResetPasswordForm({
  token,
  invite = false,
  onInvalidToken,
}: {
  token: string
  invite?: boolean
  onInvalidToken: () => void
}) {
  const consentId = useId()
  const [accepted, setAccepted] = useState(false)
  const [acceptMissing, setAcceptMissing] = useState(false)
  const navigate = useNavigate()
  const [scope, shake] = useShake()
  const form = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordFormSchema),
    defaultValues: { password: '', confirmPassword: '' },
    mode: 'onTouched',
  })
  const { errors, isSubmitting } = form.formState
  const password = useWatch({ control: form.control, name: 'password' }) ?? ''

  const onSubmit = form.handleSubmit(
    async ({ password: newPassword }) => {
      if (invite && !accepted) {
        setAcceptMissing(true)
        shake()
        return
      }
      const { error } = await authClient.resetPassword({
        newPassword,
        token,
        ...(invite ? { fetchOptions: { body: { acceptLegal: true } } } : {}),
      })
      if (error) {
        shake()
        if (error.code === 'INVALID_TOKEN') {
          onInvalidToken()
          return
        }
        // Política de la API (común/filtrada, débil): se muestra en el campo.
        if (error.code === 'PASSWORD_COMPROMISED' || error.code === 'PASSWORD_TOO_WEAK') {
          form.setError('password', { message: authErrorMessage(error) })
          return
        }
        toast.error(authErrorMessage(error))
        return
      }
      toast.success('Contraseña actualizada', {
        description: 'Cerramos tus otras sesiones por seguridad. Ya puedes iniciar sesión.',
      })
      await navigate({ to: '/login', replace: true })
    },
    () => shake(),
  )

  return (
    <form ref={scope} onSubmit={onSubmit} noValidate className="grid gap-5">
      <FormField label="Nueva contraseña" error={errors.password?.message}>
        <PasswordInput
          autoComplete="new-password"
          className="h-11"
          {...form.register('password')}
        />
      </FormField>
      <PasswordStrength password={password} />
      <FormField label="Confirmar contraseña" error={errors.confirmPassword?.message}>
        <PasswordInput
          autoComplete="new-password"
          className="h-11"
          {...form.register('confirmPassword')}
        />
      </FormField>
      {invite && (
        <div className="grid gap-1.5">
          <ConsentField
            id={consentId}
            purpose="panel_account"
            checked={accepted}
            onCheckedChange={(v) => {
              setAccepted(v)
              if (v) setAcceptMissing(false)
            }}
            invalid={acceptMissing}
            errorId={`${consentId}-error`}
          />
          {acceptMissing && (
            <p id={`${consentId}-error`} role="alert" className="text-destructive text-sm">
              Para activar tu cuenta debes aceptar los términos y la autorización de datos.
            </p>
          )}
        </div>
      )}
      <Button
        type="submit"
        size="lg"
        loading={isSubmitting}
        disabled={isSubmitting}
        className="w-full"
      >
        {!isSubmitting && <KeyRound />}
        {isSubmitting ? 'Guardando…' : 'Guardar contraseña'}
      </Button>
    </form>
  )
}
