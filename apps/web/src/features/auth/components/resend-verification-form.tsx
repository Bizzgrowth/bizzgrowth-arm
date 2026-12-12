import { zodResolver } from '@hookform/resolvers/zod'
import { Link } from '@tanstack/react-router'
import { Mail } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { authErrorMessage, authPost } from '../auth-client'
import { type ForgotPasswordFormValues, forgotPasswordFormSchema } from '../schemas'
import { FormAlert } from './form-alert'

/** Pide un nuevo enlace de confirmación. La respuesta es la misma exista o no la cuenta. */
export function ResendVerificationForm() {
  const [sent, setSent] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const form = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordFormSchema),
    defaultValues: { email: '' },
    mode: 'onTouched',
  })
  const { errors, isSubmitting } = form.formState

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setFailed(null)
    const { error } = await authPost('/send-verification-email', {
      email,
      callbackURL: `${window.location.origin}/verify-email`,
    })
    if (error && (error.status === 0 || error.status === 429 || (error.status ?? 0) >= 500)) {
      setFailed(authErrorMessage(error))
      return
    }
    setSent(true)
  })

  if (sent) {
    return (
      <div className="grid gap-4 text-center">
        <p className="text-muted-foreground text-sm">
          Si esa cuenta existe y aún no está confirmada, te enviamos un enlace nuevo.
        </p>
        <Button variant="outline" asChild>
          <Link to="/login">Volver a iniciar sesión</Link>
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {failed ? <FormAlert title={failed} /> : null}
      <FormField label="Correo electrónico" error={errors.email?.message}>
        <Input
          type="email"
          autoComplete="email"
          placeholder="tu@inmobiliaria.co"
          leading={<Mail />}
          className="h-11"
          {...form.register('email')}
        />
      </FormField>
      <Button
        type="submit"
        size="lg"
        loading={isSubmitting}
        disabled={isSubmitting}
        className="w-full"
      >
        {isSubmitting ? 'Enviando…' : 'Enviar enlace nuevo'}
      </Button>
    </form>
  )
}
