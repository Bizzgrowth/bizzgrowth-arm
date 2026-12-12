import { zodResolver } from '@hookform/resolvers/zod'
import { phoneSchema, type User, userSchema } from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Mail } from 'lucide-react'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { EditableImage } from '@/components/shared/image-editor/editable-image'
import { PhoneField } from '@/components/shared/phone-field'
import { QueryErrorState } from '@/components/shared/query-error-state'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { ROLE_LABELS } from '@/features/auth/permissions'
import { useSession } from '@/features/auth/session'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { settingsKeys } from '@/features/settings/keys'
import { userQuery } from '@/features/settings/queries'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { initials } from '@/lib/utils'

export default function ProfileTab(_props: SectionProps) {
  const session = useSession()
  const userId = session?.user.id ?? ''
  const query = useQuery({ ...userQuery(userId), enabled: Boolean(userId) })
  const readOnly = session?.user.role === 'read_only'

  return (
    <div className="grid max-w-2xl gap-6">
      {query.isPending ? (
        <TabSkeleton rows={2} />
      ) : query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <ProfileForm user={query.data} readOnly={readOnly} />
      )}
    </div>
  )
}

const profileFormSchema = z.object({
  fullName: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres').max(120),
  phone: z
    .string()
    .trim()
    .refine((v) => v === '' || phoneSchema.safeParse(v).success, 'Número de teléfono inválido'),
})
type ProfileValues = z.infer<typeof profileFormSchema>

const toForm = (u: User): ProfileValues => ({ fullName: u.fullName, phone: u.phone ?? '' })

function ProfileForm({ user, readOnly }: { user: User; readOnly: boolean }) {
  const qc = useQueryClient()
  const form = useForm<ProfileValues>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: toForm(user),
  })
  const { errors, isDirty, dirtyFields } = form.formState

  useEffect(() => {
    if (!form.formState.isDirty) form.reset(toForm(user))
  }, [user, form])

  const save = useMutation({
    mutationFn: (v: ProfileValues) => {
      const body: Record<string, unknown> = {}
      if (dirtyFields.fullName) body.fullName = v.fullName
      if (dirtyFields.phone) body.phone = v.phone || null
      return api.patch('/v1/users/me', body, { schema: userSchema })
    },
    meta: { successMessage: 'Perfil actualizado' },
    onSuccess: (u) => {
      qc.setQueryData(settingsKeys.users.detail(u.id), u)
      void qc.invalidateQueries({ queryKey: settingsKeys.users.lists() })
      // El nombre se muestra en el menú de usuario (sesión).
      void qc.invalidateQueries({ queryKey: queryKeys.session })
      form.reset(toForm(u))
    },
  })

  return (
    <SettingsSection
      title="Mi perfil"
      description="Tus datos de contacto dentro del equipo."
      readOnly={readOnly}
    >
      <form noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-5">
        <div className="flex items-center gap-5">
          <AvatarField user={user} readOnly={readOnly} />
          <div className="grid gap-1">
            <p className="flex items-center gap-1.5 text-muted-foreground text-sm">
              <Mail className="size-4" aria-hidden="true" />
              {user.email}
            </p>
            <Badge variant="soft" className="w-fit">
              {ROLE_LABELS[user.role]}
            </Badge>
            {!readOnly && (
              <p className="text-muted-foreground text-xs">
                {user.avatarUrl
                  ? 'Haz clic en tu foto para ajustarla o cambiarla.'
                  : 'Haz clic o arrastra una imagen para poner tu foto.'}
              </p>
            )}
          </div>
        </div>
        <fieldset disabled={readOnly} className="grid gap-4">
          <FormField label="Nombre completo" error={errors.fullName?.message}>
            <Input autoComplete="name" {...form.register('fullName')} />
          </FormField>
          <FormField
            label="Teléfono"
            description="Lo usamos para avisarte de escalaciones y citas asignadas."
            error={errors.phone?.message}
          >
            <Controller
              control={form.control}
              name="phone"
              render={({ field }) => (
                <PhoneField
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  disabled={readOnly}
                />
              )}
            />
          </FormField>
        </fieldset>
        {readOnly ? (
          <p className="text-muted-foreground text-xs">
            Tu rol es de solo lectura: pide a un administrador que actualice tus datos.
          </p>
        ) : (
          <div className="flex justify-end">
            <Button type="submit" loading={save.isPending} disabled={!isDirty}>
              Guardar perfil
            </Button>
          </div>
        )}
      </form>
    </SettingsSection>
  )
}

/** Foto de perfil con editor (subir, ajustar encuadre, quitar). */
function AvatarField({ user, readOnly }: { user: User; readOnly: boolean }) {
  const qc = useQueryClient()
  const onSaved = (u: User) => {
    qc.setQueryData(settingsKeys.users.detail(u.id), u)
    void qc.invalidateQueries({ queryKey: settingsKeys.users.lists() })
    // La foto se muestra en el menú de cuenta y en la barra lateral (sesión).
    void qc.invalidateQueries({ queryKey: queryKeys.session })
  }
  const upload = useMutation({
    mutationFn: (form: FormData) => api.post('/v1/users/me/avatar', form, { schema: userSchema }),
    meta: { successMessage: 'Foto de perfil actualizada' },
    onSuccess: onSaved,
  })
  const remove = useMutation({
    mutationFn: () => api.delete('/v1/users/me/avatar', { schema: userSchema }),
    meta: { successMessage: 'Foto de perfil eliminada' },
    onSuccess: onSaved,
  })
  return (
    <EditableImage
      kind="avatar"
      value={{ url: user.avatarUrl, sourceUrl: user.avatarSourceUrl, crop: user.avatarCrop }}
      alt={`Foto de ${user.fullName}`}
      fallback={
        <span className="font-display font-semibold text-muted-foreground text-xl">
          {initials(user.fullName)}
        </span>
      }
      onUpload={(form) => upload.mutateAsync(form)}
      onRemove={() => remove.mutateAsync()}
      removing={remove.isPending}
      canEdit={!readOnly}
      className="size-20"
    />
  )
}
