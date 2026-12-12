import { zodResolver } from '@hookform/resolvers/zod'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, Mail, MailCheck } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { scaleIn } from '@/motion/presets'
import { authClient, authErrorMessage } from '../auth-client'
import { type ForgotPasswordFormValues, forgotPasswordFormSchema } from '../schemas'
import { useShake } from '../use-shake'

export function ForgotPasswordForm() {
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [scope, shake] = useShake()
  const form = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordFormSchema),
    defaultValues: { email: '' },
    mode: 'onTouched',
  })
  const { errors, isSubmitting } = form.formState

  const onSubmit = form.handleSubmit(
    async ({ email }) => {
      const { error } = await authClient.requestPasswordReset({
        email,
        redirectTo: `${window.location.origin}/reset-password`,
      })
      // Por seguridad no se revela si el correo existe: solo fallos de red/servidor.
      if (error && (error.status === 0 || error.status === 429 || error.status >= 500)) {
        shake()
        toast.error(authErrorMessage(error))
        return
      }
      setSentTo(email)
    },
    () => shake(),
  )

  return (
    <AnimatePresence mode="wait" initial={false}>
      {sentTo ? (
        <m.div
          key="sent"
          variants={scaleIn}
          initial="hidden"
          animate="visible"
          className="grid gap-5 text-center"
        >
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-success/12 text-success">
            <MailCheck className="size-7" />
          </div>
          <div className="grid gap-1.5">
            <h2 className="font-semibold text-lg">Revisa tu correo</h2>
            <p className="text-muted-foreground text-sm">
              Si <span className="font-medium text-foreground">{sentTo}</span> tiene una cuenta, te
              enviamos un enlace para restablecer la contraseña. Sirve una sola vez y vence en 30
              minutos.
            </p>
          </div>
          <div className="grid gap-2">
            <Button variant="outline" onClick={() => setSentTo(null)}>
              Usar otro correo
            </Button>
            <Button variant="ghost" asChild>
              <Link to="/login">
                <ArrowLeft />
                Volver a iniciar sesión
              </Link>
            </Button>
          </div>
        </m.div>
      ) : (
        <m.form
          key="form"
          ref={scope}
          onSubmit={onSubmit}
          noValidate
          className="grid gap-5"
          exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.15 } }}
        >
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
          <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
            {isSubmitting ? 'Enviando…' : 'Enviar enlace'}
          </Button>
        </m.form>
      )}
    </AnimatePresence>
  )
}
