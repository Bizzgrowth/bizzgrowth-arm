import type { User } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { UserPlus, Users } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatPhone, formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { ROLE_LABELS } from '@/features/auth/permissions'
import { useSession } from '@/features/auth/session'
import { toast } from '@/lib/toast'
import { initials } from '@/lib/utils'
import { listItem, spring } from '@/motion/presets'
import { SettingsSection, TabSkeleton } from '../../components/settings-section'
import { usersQuery } from '../../queries'
import { TeamMfaPolicy } from '../security-tenant-policy'
import { useUserMutations } from './use-user-mutations'
import { userActionEntries } from './user-actions'
import { EditUserDialog, InviteDialog, InviteLinkDialog } from './user-dialogs'

const roleVariant = { admin: 'gold', agent: 'soft', read_only: 'secondary' } as const
const STATUS = {
  active: { label: 'Activo', variant: 'success' },
  invited: { label: 'Invitación pendiente', variant: 'warning' },
  inactive: { label: 'Desactivado', variant: 'secondary' },
} as const

type Pending = { kind: 'deactivate' | 'delete'; user: User } | null

/**
 * Configuración › Equipo y roles: miembros e invitaciones y, para el admin, la verificación en dos
 * pasos obligatoria de la inmobiliaria (antes en Mi cuenta › Seguridad; afecta a todo el
 * equipo, así que vive aquí).
 */
export default function TeamTab(props: SectionProps) {
  const can = useContractPermission()
  return (
    <div className="grid gap-6">
      <TeamMembers {...props} />
      {can('settings:manage') && <TeamMfaPolicy />}
    </div>
  )
}

function TeamMembers({ canManage }: SectionProps) {
  const query = useQuery(usersQuery)
  const session = useSession()
  const mutations = useUserMutations()
  const [inviteOpen, setInviteOpen] = useState(false)
  const [editing, setEditing] = useState<User | null>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [inviteLink, setInviteLink] = useState<{ email: string; url: string } | null>(null)

  if (query.isPending) return <TabSkeleton rows={4} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />

  const users = query.data.items
  const meId = session?.user.id

  const onResend = (user: User) =>
    mutations.resend.mutate(user.id, {
      onSuccess: (r) => {
        if (r.inviteUrl) setInviteLink({ email: user.email, url: r.inviteUrl })
        else toast.success(`Invitación reenviada a ${user.email}`)
      },
    })

  return (
    <SettingsSection
      title="Miembros del equipo"
      description="Invita a tu equipo por correo y define qué puede hacer cada persona."
      readOnly={!canManage}
      contentClassName="px-0 sm:px-5"
      actions={
        canManage && (
          <Button onClick={() => setInviteOpen(true)}>
            <UserPlus />
            Invitar usuario
          </Button>
        )
      }
    >
      {users.length === 0 ? (
        <EmptyState
          titleAs="h4"
          icon={Users}
          title="Aún no hay usuarios"
          description="Invita a tus asesores para que gestionen leads, citas y escalaciones."
        />
      ) : (
        <ul className="@container grid gap-2" aria-label="Usuarios del equipo">
          <AnimatePresence initial={false}>
            {users.map((user) => {
              const entries = canManage
                ? userActionEntries(user, user.id === meId, {
                    onEdit: () => setEditing(user),
                    onRole: (role) => mutations.changeRole.mutate({ id: user.id, role }),
                    onDeactivate: () => setPending({ kind: 'deactivate', user }),
                    onActivate: () => mutations.activate.mutate(user.id),
                    onDelete: () => setPending({ kind: 'delete', user }),
                    onResend: () => onResend(user),
                  })
                : []
              return (
                <ActionContextMenu key={user.id} entries={entries}>
                  <m.li
                    layout
                    variants={listItem}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    transition={spring.layout}
                    className="flex flex-col gap-3 border-b px-5 py-3.5 last:border-b-0 sm:rounded-xl sm:border sm:px-4 sm:last:border-b @2xl:flex-row @2xl:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar className="size-10">
                        {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
                        <AvatarFallback>{initials(user.fullName)}</AvatarFallback>
                      </Avatar>
                      <div className="grid min-w-0 gap-0.5">
                        <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
                          <span className="truncate">{user.fullName}</span>
                          {user.id === meId && <Badge variant="outline">Tú</Badge>}
                        </p>
                        <p className="truncate text-muted-foreground text-xs">
                          {user.email}
                          {user.phone ? ` · ${formatPhone(user.phone)}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pl-13 @2xl:pl-0">
                      <Badge variant={roleVariant[user.role]}>{ROLE_LABELS[user.role]}</Badge>
                      <Badge variant={STATUS[user.status].variant}>
                        {STATUS[user.status].label}
                      </Badge>
                      <span className="hidden text-muted-foreground text-xs @3xl:inline">
                        Desde {formatRelative(user.createdAt)}
                      </span>
                      <RowActionsMenu entries={entries} label={`Acciones para ${user.fullName}`} />
                    </div>
                  </m.li>
                </ActionContextMenu>
              )
            })}
          </AnimatePresence>
        </ul>
      )}

      {canManage && (
        <>
          <InviteDialog
            open={inviteOpen}
            onOpenChange={setInviteOpen}
            onInvited={(r) => {
              if (r.inviteUrl) setInviteLink({ email: r.user.email, url: r.inviteUrl })
            }}
          />
          <EditUserDialog
            user={editing}
            isMe={editing?.id === meId}
            onOpenChange={(o) => !o && setEditing(null)}
            onSaved={mutations.replace}
          />
          <InviteLinkDialog link={inviteLink} onClose={() => setInviteLink(null)} />
          <ConfirmDialog
            open={pending?.kind === 'deactivate'}
            onOpenChange={(o) => !o && setPending(null)}
            title={`¿Desactivar a ${pending?.user.fullName ?? ''}?`}
            description="No podrá iniciar sesión y se cerrarán sus sesiones abiertas. Puedes reactivarlo cuando quieras."
            confirmLabel="Desactivar"
            destructive
            loading={mutations.deactivate.isPending}
            onConfirm={() =>
              pending &&
              mutations.deactivate.mutate(pending.user.id, { onSettled: () => setPending(null) })
            }
          />
          <ConfirmDialog
            open={pending?.kind === 'delete'}
            onOpenChange={(o) => !o && setPending(null)}
            title={`¿Eliminar a ${pending?.user.fullName ?? ''}?`}
            description="Esta acción no se puede deshacer. Sus leads y citas asignados quedarán sin asesor."
            confirmLabel="Eliminar usuario"
            destructive
            loading={mutations.remove.isPending}
            onConfirm={() =>
              pending &&
              mutations.remove.mutate(pending.user.id, { onSettled: () => setPending(null) })
            }
          />
        </>
      )}
    </SettingsSection>
  )
}
