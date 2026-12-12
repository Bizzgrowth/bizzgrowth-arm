import { emailSchema, passwordSchema } from '@inmobiliaria/contracts'
import { z } from 'zod'

/** Esquemas de formulario (UI). Los del contrato con la API viven en @inmobiliaria/contracts. */

export const loginFormSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'La contraseña es obligatoria'),
  rememberMe: z.boolean(),
})
export type LoginFormValues = z.infer<typeof loginFormSchema>

export const forgotPasswordFormSchema = z.object({ email: emailSchema })
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordFormSchema>

export const resetPasswordFormSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z.string().min(1, 'Confirma tu contraseña'),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Las contraseñas no coinciden',
  })
export type ResetPasswordFormValues = z.infer<typeof resetPasswordFormSchema>
