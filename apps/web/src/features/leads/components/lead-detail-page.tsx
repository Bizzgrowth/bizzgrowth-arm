import type { LeadDetail, LeadStatus } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { Combine, Hourglass, Pencil, Siren, Trash2, Users } from 'lucide-react'
import { m } from 'motion/react'
import { useState, useSyncExternalStore } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { EmployeeIaPausedIcon } from '@/components/shared/employee-ia-icon'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton, SkeletonText } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePermissions } from '@/features/auth/use-permissions'
import { CHANNEL_LABEL, ChannelIcon } from '@/features/channels/channel-icon'
import { formatRelative } from '@/features/properties/format'
import { useAssignableTeam } from '@/features/properties/team'
import { isApiError } from '@/lib/api-client'
import { cn, initials } from '@/lib/utils'
import { staggerContainer, staggerItem } from '@/motion/presets'
import { leadContactLine, leadDisplayName, STATUS_DOT, STATUS_LABEL } from '../labels'
import { useChangeLeadStatus, useDeleteLead, useUpdateLead } from '../mutations'
import { leadDetailQuery } from '../queries'
import { LEAD_STATUS_ORDER } from '../search'
import { ConversationPanel } from './conversation-panel'
import { LeadAppointments } from './lead-appointments'
import { LeadConsentsCard } from './lead-consents-card'
import { LeadDataRightsCard } from './lead-data-rights-card'
import { LeadMergeDialog } from './lead-merge-dialog'
import { LeadMergesCard } from './lead-merges-card'
import { LeadNotesCard } from './lead-notes-card'
import { LeadPhoto } from './lead-photo'
import { LeadProfileCard } from './lead-profile-card'
import { LeadPropertyViews } from './lead-property-views'
import { LeadReviewBadges } from './lead-review-badges'
import { LeadReviewPanel } from './lead-review-panel'
import { LeadScoreCard } from './lead-score-card'
import { LeadTeamNotesCard } from './lead-team-notes-card'
import { OverPlanBadge } from './over-plan-badge'

const route = getRouteApi('/_app/leads/$id/')
const NONE = '__none__'
const DESKTOP = '(min-width: 1024px)'

/** Una sola disposición montada (evita duplicar la conversación y su conexión SSE). */
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mql = window.matchMedia?.(DESKTOP)
      mql?.addEventListener('change', cb)
      return () => mql?.removeEventListener('change', cb)
    },
    () => window.matchMedia?.(DESKTOP).matches ?? true,
    () => true,
  )
}

export function LeadDetailPage() {
  const { id } = route.useParams()
  const { data: lead, isPending, error } = useQuery(leadDetailQuery(id))

  if (isPending) return <DetailSkeleton />
  if (!lead) {
    return (
      <Card className="py-0">
        <EmptyState
          icon={Users}
          title={
            isApiError(error) && error.isNotFound
              ? 'Lead no encontrado'
              : 'No se pudo cargar el lead'
          }
          description={
            isApiError(error) && error.isNotFound
              ? 'Puede que se haya eliminado o que pertenezca a otra inmobiliaria.'
              : 'Revisa tu conexión e inténtalo de nuevo.'
          }
          actions={
            <Button variant="outline" asChild>
              <Link to="/leads">Volver a leads</Link>
            </Button>
          }
        />
      </Card>
    )
  }
  return <LeadDetailView lead={lead} />
}

function LeadDetailView({ lead }: { lead: LeadDetail }) {
  const { can, isAdmin } = usePermissions()
  const canWrite = can('leads:write')
  const navigate = useNavigate()
  const move = useChangeLeadStatus()
  const remove = useDeleteLead()
  const [confirmDelete, setConfirmDelete] = useState(false)
  // unir con el mismo cliente de otro canal (borra el fusionado → mismo permiso que borrar).
  const canMerge = can('leads:delete')
  const [merging, setMerging] = useState(false)
  const desktop = useIsDesktop()

  const side = (
    <>
      <LeadScoreCard value={lead.score} computed={lead.computedScore} />
      <LeadProfileCard lead={lead} />
      <AssignedCard lead={lead} canWrite={canWrite} />
      <LeadMergesCard leadId={lead.id} />
      <LeadNotesCard key={lead.updatedAt} lead={lead} canWrite={canWrite} />
      <LeadTeamNotesCard leadId={lead.id} canWrite={canWrite} />
      <LeadConsentsCard leadId={lead.id} />
      <LeadDataRightsCard leadId={lead.id} leadName={leadDisplayName(lead)} />
    </>
  )
  const activity = (
    <>
      <LeadPropertyViews leadId={lead.id} canWrite={canWrite} />
      <LeadAppointments leadId={lead.id} canWrite={canWrite} />
    </>
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        eyebrow={
          <span className="inline-flex items-center gap-2">
            <span
              className={cn('size-2 rounded-full', STATUS_DOT[lead.status])}
              aria-hidden="true"
            />
            {lead.isContact ? 'Contacto' : STATUS_LABEL[lead.status]} · último contacto{' '}
            {formatRelative(lead.lastContactAt ?? lead.createdAt)}
          </span>
        }
        leading={<LeadPhoto lead={lead} name={leadDisplayName(lead)} />}
        title={leadDisplayName(lead)}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5">
              <ChannelIcon channel={lead.channel} />
              <span>{CHANNEL_LABEL[lead.channel]}</span>
            </span>
            {lead.name && <span className="tabular-nums">{leadContactLine(lead)}</span>}
            {lead.hasCriticalEscalation && (
              <Badge variant="destructive">
                <Siren />
                Escalación crítica
              </Badge>
            )}
            {lead.botPaused && (
              <Badge variant="warning">
                <EmployeeIaPausedIcon />
                Empleado IA en pausa
              </Badge>
            )}
            {lead.isContact && (
              <Badge variant="secondary">
                <Hourglass />
                Aún no es lead: se registra cuando responda
              </Badge>
            )}
            {lead.overPlan && <OverPlanBadge />}
            <LeadReviewBadges lead={lead} />
          </span>
        }
        actions={
          canWrite && (
            <>
              {/* Un contacto que aún no responde no está en el embudo (sin estado). */}
              {!lead.isContact && (
                <Select
                  value={lead.status}
                  onValueChange={(v) => move.mutate({ id: lead.id, status: v as LeadStatus })}
                >
                  <SelectTrigger className="w-40" aria-label="Estado del lead">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LEAD_STATUS_ORDER.map((s) => (
                      <SelectItem key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button variant="outline" asChild>
                <Link to="/leads/$id/edit" params={{ id: lead.id }}>
                  <Pencil />
                  Editar
                </Link>
              </Button>
              {canMerge && (
                <Button variant="outline" onClick={() => setMerging(true)}>
                  <Combine />
                  Unir con otro
                </Button>
              )}
              {isAdmin && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="Eliminar lead"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 />
                </Button>
              )}
            </>
          )
        }
      />

      <LeadReviewPanel lead={lead} canWrite={canWrite} />

      {/* Escritorio: conversación al centro y paneles a la derecha. */}
      {desktop ? (
        <m.div
          variants={staggerContainer(0.06)}
          initial="hidden"
          animate="visible"
          className="grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-6"
        >
          <m.div variants={staggerItem} className="grid content-start gap-6">
            <ConversationPanel lead={lead} canWrite={canWrite} />
            <div className="grid gap-6 xl:grid-cols-2">{activity}</div>
          </m.div>
          <m.div variants={staggerItem} className="grid content-start gap-6">
            {side}
          </m.div>
        </m.div>
      ) : (
        /* Móvil/tablet: pestañas para no apilar todo. */
        <Tabs defaultValue="chat">
          <TabsList aria-label="Secciones del lead" className="w-full">
            <TabsTrigger value="chat" className="flex-1">
              Conversación
            </TabsTrigger>
            <TabsTrigger value="profile" className="flex-1">
              Perfil
            </TabsTrigger>
            <TabsTrigger value="activity" className="flex-1">
              Actividad
            </TabsTrigger>
          </TabsList>
          <TabsContent value="chat">
            <ConversationPanel lead={lead} canWrite={canWrite} />
          </TabsContent>
          <TabsContent value="profile" className="grid gap-4">
            {side}
          </TabsContent>
          <TabsContent value="activity" className="grid gap-4">
            {activity}
          </TabsContent>
        </Tabs>
      )}

      {canMerge && <LeadMergeDialog lead={lead} open={merging} onOpenChange={setMerging} />}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Eliminar lead"
        description={`Se eliminará ${leadDisplayName(lead)} con su historial. Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        destructive
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(lead.id, {
            onSuccess: () => void navigate({ to: '/leads' }),
            onSettled: () => setConfirmDelete(false),
          })
        }
      />
    </div>
  )
}

function AssignedCard({ lead, canWrite }: { lead: LeadDetail; canWrite: boolean }) {
  const { members } = useAssignableTeam()
  const update = useUpdateLead(lead.id)
  const user = lead.assignedUser
  return (
    <Card>
      <CardHeader>
        <CardTitle>Asesor asignado</CardTitle>
      </CardHeader>
      <CardContent className="flex items-center gap-3">
        <Avatar className="size-10">
          {user?.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
          <AvatarFallback>{user ? initials(user.fullName) : '—'}</AvatarFallback>
        </Avatar>
        {canWrite ? (
          <Select
            value={lead.assignedTo ?? NONE}
            onValueChange={(v) => {
              const assignedTo = v === NONE ? null : v
              const member = members.find((u) => u.id === assignedTo)
              update.mutate({
                patch: { assignedTo },
                preview: {
                  assignedUser: member
                    ? {
                        id: member.id,
                        fullName: member.fullName,
                        avatarUrl: member.avatarUrl,
                        phone: member.phone,
                      }
                    : null,
                },
              })
            }}
          >
            <SelectTrigger aria-label="Asesor asignado">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Sin asignar</SelectItem>
              {lead.assignedTo && !members.some((u) => u.id === lead.assignedTo) && user && (
                <SelectItem value={lead.assignedTo}>{user.fullName}</SelectItem>
              )}
              {members.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.fullName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-sm">{user?.fullName ?? 'Sin asignar'}</span>
        )}
      </CardContent>
    </Card>
  )
}

function DetailSkeleton() {
  return (
    <div className="grid gap-6" aria-busy="true">
      <div className="grid gap-2">
        <Skeleton className="h-3.5 w-48" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-40" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <Skeleton className="h-[28rem] w-full rounded-2xl" />
        <div className="grid content-start gap-6">
          <div className="grid gap-3 rounded-2xl border p-5">
            <Skeleton className="h-4 w-24" />
            <SkeletonText lines={5} />
          </div>
          <div className="grid gap-3 rounded-2xl border p-5">
            <Skeleton className="h-4 w-24" />
            <SkeletonText lines={6} />
          </div>
        </div>
      </div>
    </div>
  )
}
