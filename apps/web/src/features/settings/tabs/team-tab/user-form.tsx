import { phoneSchema, type UserRole, userRoleSchema } from '@inmobiliaria/contracts'
import { MailPlus, Pencil } from 'lucide-react'
import { Controller, type UseFormReturn, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { PhoneInput } from '@/components/shared/phone-input'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ROLE_LABELS } from '@/features/auth/permissions'

const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: 'Acceso total: equipo, facturación, WhatsApp e integraciones.',
  agent: 'Gestiona propiedades, leads, citas y escalaciones.',
  read_only: 'Puede ver todo, sin modificar nada.',
}

function RoleSelect({
  value,
  onChange,
  disabled,
}: {
  value: UserRole
  onChange: (role: UserRole) => void
  disabled?: boolean
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => onChange(userRoleSchema.parse(v))}
      disabled={disabled}
    >
      <SelectTrigger aria-label="Rol">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {userRoleSchema.options.map((r) => (
          <SelectItem key={r} value={r}>
            {ROLE_LABELS[r]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const optionalPhone = z
  .string()
  .trim()
  .refine((v) => v === '' || phoneSchema.safeParse(v).success, 'Número de teléfono inválido')

export const userFormSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'El correo es obligatorio')
    .pipe(z.email('Correo electrónico inválido')),
  fullName: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres').max(120),
  role: userRoleSchema,
  phone: optionalPhone,
})
export type UserFormValues = z.infer<typeof userFormSchema>

/**
 * Campos del usuario, IDÉNTICOS al invitar y al editar (O-3 de v1: editar se veía distinto de
 * crear). Mismo orden, controles y ayudas; al editar el correo queda de solo lectura porque es
 * el usuario de acceso, y el propio rol no se puede cambiar.
 */
export function UserFormFields({
  form,
  mode,
  roleLocked = false,
}: {
  form: UseFormReturn<UserFormValues>
  mode: 'invite' | 'edit'
  roleLocked?: boolean
}) {
  const { errors } = form.formState
  const role = useWatch({ control: form.control, name: 'role' })
  return (
    <>
      <FormField label="Nombre completo" error={errors.fullName?.message}>
        <Input autoComplete="name" {...form.register('fullName')} />
      </FormField>
      <FormField
        label="Correo electrónico"
        error={errors.email?.message}
        description={
          mode === 'edit'
            ? 'Es su usuario de acceso: no se puede cambiar.'
            : 'Le llegará la invitación a este correo.'
        }
      >
        <Input
          type="email"
          autoComplete="email"
          readOnly={mode === 'edit'}
          className={mode === 'edit' ? 'bg-muted/50 text-muted-foreground' : undefined}
          {...form.register('email')}
        />
      </FormField>
      <FormField label="Teléfono (opcional)" error={errors.phone?.message}>
        <Controller
          control={form.control}
          name="phone"
          render={({ field }) => (
            <PhoneInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} />
          )}
        />
      </FormField>
      <FormField
        label="Rol"
        description={roleLocked ? 'No puedes cambiar tu propio rol.' : ROLE_DESCRIPTIONS[role]}
      >
        <Controller
          control={form.control}
          name="role"
          render={({ field }) => (
            <RoleSelect value={field.value} onChange={field.onChange} disabled={roleLocked} />
          )}
        />
      </FormField>
    </>
  )
}

/** Cabecera común de los dos diálogos (mismo icono, título y descripción). */
export function UserDialogHeader({ mode, email }: { mode: 'invite' | 'edit'; email?: string }) {
  const Icon = mode === 'invite' ? MailPlus : Pencil
  return (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2">
        <Icon className="size-5 text-primary" aria-hidden="true" />
        {mode === 'invite' ? 'Invitar usuario' : 'Editar usuario'}
      </DialogTitle>
      <DialogDescription>
        {mode === 'invite'
          ? 'Recibirá un enlace de un solo uso (válido 7 días) para crear su contraseña.'
          : `Cambia los datos y el rol de ${email ?? 'este usuario'}.`}
      </DialogDescription>
    </DialogHeader>
  )
}
