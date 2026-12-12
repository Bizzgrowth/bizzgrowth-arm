import type { User } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Pencil, Users } from 'lucide-react'
import { useState } from 'react'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { useSession } from '@/features/auth/session'
import { useAssignableTeam } from '@/features/properties/team'
import { SettingsSection } from '@/features/settings/components/settings-section'
import { initials } from '@/lib/utils'
import { advisorAvailabilityQuery } from '../api'
import { summarizeWeek } from '../format'
import { AdvisorScheduleDialog } from './advisor-schedule-dialog'

function AdvisorRow({
  user,
  isMe,
  canEdit,
  teamSummary,
}: {
  user: User
  isMe: boolean
  canEdit: boolean
  teamSummary: string[]
}) {
  const [open, setOpen] = useState(false)
  const target = isMe ? 'me' : user.id
  const query = useQuery(advisorAvailabilityQuery(target))
  const data = query.data
  const own = data && !data.usesTeamHours
  const lines = own ? summarizeWeek(data.slots.filter((s) => s.isActive)) : teamSummary
  const entries = tidyEntries([
    {
      type: 'item',
      id: 'edit',
      icon: <Pencil />,
      label: canEdit ? 'Editar horario' : 'Ver horario',
      onSelect: () => setOpen(true),
    },
  ])
  return (
    <ActionContextMenu entries={entries}>
      <li className="flex flex-col gap-3 border-b px-5 py-3.5 last:border-b-0 sm:rounded-xl sm:border sm:px-4 sm:last:border-b md:flex-row md:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar className="size-10">
            {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
            <AvatarFallback>{initials(user.fullName)}</AvatarFallback>
          </Avatar>
          <div className="grid min-w-0 gap-0.5">
            <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
              <span className="truncate">{user.fullName}</span>
              {isMe && <Badge variant="outline">Tú</Badge>}
            </p>
            {query.isPending ? (
              <Skeleton className="h-3 w-48" />
            ) : query.isError ? (
              <p className="text-destructive text-xs">No se pudo cargar su horario.</p>
            ) : (
              <p className="text-muted-foreground text-xs">{lines.join(' · ')}</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 pl-13 md:pl-0">
          {data && (
            <Badge variant={own ? 'soft' : 'secondary'}>
              {own ? 'Horario propio' : 'Del equipo'}
            </Badge>
          )}
          {(data?.blocks.length ?? 0) > 0 && (
            <Badge variant="warning">{data?.blocks.length} bloqueo(s)</Badge>
          )}
          <RowActionsMenu entries={entries} label={`Acciones de ${user.fullName}`} />
        </div>
        <AdvisorScheduleDialog
          userId={target}
          name={isMe ? 'ti' : user.fullName}
          teamSummary={teamSummary}
          open={open}
          onOpenChange={setOpen}
          canEdit={canEdit}
        />
      </li>
    </ActionContextMenu>
  )
}

/**
 * Horario de cada asesor (editor web de `advisor_availability` y sus bloqueos): el admin
 * edita el de cualquiera; el asesor, solo el suyo. Sin horario propio manda el del equipo.
 */
export function AdvisorsSection({ teamSummary }: { teamSummary: string[] }) {
  const can = useContractPermission()
  const meId = useSession()?.user.id
  const team = useAssignableTeam()
  const manageAll = can('team:manage')
  return (
    <SettingsSection
      title="Horario de cada asesor"
      description="Si un asesor atiende en otros días u horas, dale un horario propio. Sus bloqueos (vacaciones, reuniones) también cuentan."
      contentClassName="px-0 sm:px-5"
    >
      {team.isPending ? (
        <div className="grid gap-2 px-5 sm:px-0">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : team.members.length === 0 ? (
        <EmptyState
          titleAs="h4"
          icon={Users}
          title="Sin asesores activos"
          description="Invita a tu equipo en Configuración › Equipo."
        />
      ) : (
        <ul className="grid gap-2" aria-label="Asesores">
          {team.members.map((u) => (
            <AdvisorRow
              key={u.id}
              user={u}
              isMe={u.id === meId}
              canEdit={manageAll || (u.id === meId && can('profile:write'))}
              teamSummary={teamSummary}
            />
          ))}
        </ul>
      )}
    </SettingsSection>
  )
}
