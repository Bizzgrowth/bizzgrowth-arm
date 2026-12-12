import { zodResolver } from '@hookform/resolvers/zod'
import {
  type Paginated,
  type User,
  type UserInviteResult,
  userInviteResultSchema,
  userSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Link2, Send } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { CopyButton } from '@/components/shared/copy-button'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { api, isApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { InlineNotice } from '../../components/settings-section'
import { errorMessage } from '../../form-utils'
import { listKey } from './use-user-mutations'
import { UserDialogHeader, UserFormFields, type UserFormValues, userFormSchema } from './user-form'

export function InviteDialog({
  open,
  onOpenChange,
  onInvited,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onInvited: (result: UserInviteResult) => void
}) {
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const form = useForm<UserFormValues>({
    resolver: zodResolver(userFormSchema),
    defaultValues: { email: '', fullName: '', role: 'agent', phone: '' },
    mode: 'onTouched',
  })
  const invite = useMutation({
    mutationFn: (v: UserFormValues) =>
      api.post(
        '/v1/users/invite',
        { email: v.email, fullName: v.fullName, role: v.role, phone: v.phone || undefined },
        { schema: userInviteResultSchema },
      ),
    // S-2 de v1 (fallaba sin avisar): todo error se muestra en el propio diálogo.
    meta: { silentError: true },
    onSuccess: (r) => {
      qc.setQueryData<Paginated<User>>(listKey, (page) =>
        page ? { ...page, items: [...page.items, r.user], total: page.total + 1 } : page,
      )
      if (r.emailSent) toast.success(`Invitación enviada a ${r.user.email}`)
      onInvited(r)
      close()
    },
    onError: (e) => {
      if (isApiError(e) && e.code === 'USER_ALREADY_EXISTS') {
        form.setError('email', { message: 'Ya existe un usuario con ese correo' })
        return
      }
      if (isApiError(e) && e.code === 'PLAN_LIMIT') {
        setError(`${e.message} Puedes cambiarlo en Configuración › Facturación.`)
        return
      }
      setError(errorMessage(e, 'No se pudo enviar la invitación'))
    },
  })

  const close = () => {
    onOpenChange(false)
    form.reset()
    setError(null)
    invite.reset()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      dirty={form.formState.isDirty}
    >
      <DialogContent>
        <UserDialogHeader mode="invite" />
        <form
          id="invite-form"
          noValidate
          onSubmit={form.handleSubmit((v) => {
            setError(null)
            invite.mutate(v)
          })}
          className="grid gap-4"
        >
          <UserFormFields form={form} mode="invite" />
          {error && <InlineNotice tone="destructive" title={error} />}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancelar
          </Button>
          <Button type="submit" form="invite-form" loading={invite.isPending}>
            <Send />
            Enviar invitación
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Editar usuario (O-3 de v1): el mismo formulario que invitar. */
export function EditUserDialog({
  user,
  isMe,
  onOpenChange,
  onSaved,
}: {
  user: User | null
  isMe: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (user: User) => void
}) {
  return (
    <Dialog open={user !== null} onOpenChange={onOpenChange} dirty="auto">
      <DialogContent>
        {user && (
          <EditUserForm
            key={user.id}
            user={user}
            isMe={isMe}
            onDone={(u) => {
              onSaved(u)
              onOpenChange(false)
            }}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function EditUserForm({
  user,
  isMe,
  onDone,
  onCancel,
}: {
  user: User
  isMe: boolean
  onDone: (user: User) => void
  onCancel: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<UserFormValues>({
    resolver: zodResolver(userFormSchema),
    defaultValues: {
      email: user.email,
      fullName: user.fullName,
      phone: user.phone ?? '',
      role: user.role,
    },
    mode: 'onTouched',
  })
  const { isDirty, dirtyFields } = form.formState
  const save = useMutation({
    mutationFn: (v: UserFormValues) => {
      const body: Record<string, unknown> = {}
      if (dirtyFields.fullName) body.fullName = v.fullName
      if (dirtyFields.phone) body.phone = v.phone || null
      if (dirtyFields.role && !isMe) body.role = v.role
      return api.patch(`/v1/users/${user.id}`, body, { schema: userSchema })
    },
    meta: { silentError: true, successMessage: 'Usuario actualizado' },
    onSuccess: onDone,
    onError: (e) =>
      setError(
        isApiError(e) && e.code === 'LAST_ADMIN'
          ? 'No puedes quitar el rol de administrador al último administrador activo.'
          : errorMessage(e, 'No se pudo guardar'),
      ),
  })

  return (
    <>
      <UserDialogHeader mode="edit" email={user.email} />
      <form
        id="edit-user-form"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          setError(null)
          save.mutate(v)
        })}
        className="grid gap-4"
      >
        <UserFormFields form={form} mode="edit" roleLocked={isMe} />
        {error && <InlineNotice tone="destructive" title={error} />}
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" form="edit-user-form" loading={save.isPending} disabled={!isDirty}>
          <CheckCircle2 />
          Guardar cambios
        </Button>
      </DialogFooter>
    </>
  )
}

/** Enlace de invitación cuando el correo no se pudo enviar (SMTP no configurado). */
export function InviteLinkDialog({
  link,
  onClose,
}: {
  link: { email: string; url: string } | null
  onClose: () => void
}) {
  return (
    <Dialog open={link !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="size-5 text-primary" aria-hidden="true" />
            Comparte el enlace de invitación
          </DialogTitle>
          <DialogDescription>
            El usuario quedó creado, pero no pudimos enviar el correo porque el correo saliente no
            está configurado. Envíale este enlace a {link?.email} por WhatsApp u otro medio.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-xl border bg-muted/40 p-2 pl-3">
          <code className="min-w-0 flex-1 truncate font-mono text-xs">{link?.url}</code>
          {link && <CopyButton value={link.url} label="Copiar enlace" showLabel />}
        </div>
        <InlineNotice tone="info" icon={<CheckCircle2 />}>
          El enlace es de un solo uso y vence en 7 días. Configura el correo en Integraciones para
          que las invitaciones lleguen solas.
        </InlineNotice>
        <DialogFooter>
          <Button onClick={onClose}>Listo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
