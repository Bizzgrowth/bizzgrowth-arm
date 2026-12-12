import type { EscalationDetail } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ExternalLink, MessageCircle, Wrench } from 'lucide-react'
import { m } from 'motion/react'
import { useState } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { ESCALATION_CATEGORY_LABELS } from '@/lib/labels'
import { staggerContainer } from '@/motion/presets'
import { teamQueryOptions, useEscalationActions } from '../api'
import { NoteDialog, ResolveDialog } from '../components/action-dialogs'
import { AttachmentsPanel } from '../components/attachments-panel'
import { ConversationExcerpt } from '../components/conversation-excerpt'
import { HistoryTimeline } from '../components/history-timeline'
import { DetailHeader, type DialogKind } from './detail-header'
import { DetailSidebar } from './detail-sidebar'
import { Info, NoteForm, Section } from './parts'

export function DetailView({ escalation: e }: { escalation: EscalationDetail }) {
  const session = useSession()
  const { can, isAdmin } = usePermissions()
  const canManage = can('escalations:manage')
  const me = session?.user.id ?? ''
  const actions = useEscalationActions(e.id)
  const team = useQuery({ ...teamQueryOptions(), enabled: canManage })
  const [dialog, setDialog] = useState<DialogKind>(null)

  const isMine = e.assignedTo === me
  const canResolve =
    canManage &&
    (e.status === 'open' || e.status === 'in_progress') &&
    (!e.assignedTo || isMine || isAdmin)
  const canReassign = isAdmin && (e.status === 'open' || e.status === 'in_progress')
  const assigned =
    e.assignedUser ?? (e.assignedTo ? team.data?.find((u) => u.id === e.assignedTo) : null)
  const assignedName = assigned ? ('fullName' in assigned ? assigned.fullName : '') : null

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <DetailHeader
        escalation={e}
        canManage={canManage}
        canReassign={canReassign}
        canResolve={canResolve}
        me={me}
        actions={actions}
        teamMembers={team.data}
        teamPending={team.isPending}
        assignedName={assignedName}
        setDialog={setDialog}
      />

      <m.div
        variants={staggerContainer(0.07, 0.1)}
        initial="hidden"
        animate="visible"
        className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]"
      >
        <div className="grid min-w-0 content-start gap-6">
          <Section title="Detalle del caso" icon={<Wrench className="size-4" />}>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Info label="Categoría">
                {e.problemCategory
                  ? ESCALATION_CATEGORY_LABELS[e.problemCategory]
                  : 'Sin categoría'}
              </Info>
              <Info label="Reportado por">{e.reporterName ?? e.lead?.name ?? '—'}</Info>
              <Info label="Descripción" className="sm:col-span-2">
                <span className="whitespace-pre-wrap">
                  {e.reasonDetail ?? 'Sin descripción adicional.'}
                </span>
              </Info>
              {e.resolutionNotes && (
                <Info label="Resolución" className="sm:col-span-2">
                  <span className="block whitespace-pre-wrap rounded-lg border border-success/30 bg-success/8 px-3 py-2">
                    {e.resolutionNotes}
                  </span>
                </Info>
              )}
            </dl>
          </Section>

          <Section
            title="Conversación"
            description="Últimos mensajes con el cliente por WhatsApp"
            icon={<MessageCircle className="size-4" />}
            action={
              e.conversation && (
                <Badge variant={e.conversation.botPaused ? 'warning' : 'success'}>
                  <EmployeeIaIcon />
                  {e.conversation.botPaused ? 'Empleado IA en pausa' : 'Empleado IA activo'}
                </Badge>
              )
            }
          >
            <ConversationExcerpt conversationId={e.conversationId} />
            {e.lead && (
              <Button variant="link" size="sm" asChild className="mt-3">
                <Link to="/leads/$id" params={{ id: e.lead.id }}>
                  Ver conversación completa
                  <ExternalLink />
                </Link>
              </Button>
            )}
          </Section>

          <Section
            title="Adjuntos"
            description="Fotos o documentos del problema"
            action={<Badge variant="secondary">{e.attachments.length}</Badge>}
          >
            <AttachmentsPanel
              attachments={e.attachments}
              canManage={canManage && e.status !== 'closed'}
              uploading={actions.upload.isPending}
              onUpload={(f) => actions.upload.mutate(f)}
              onRemove={(attId) => actions.removeAttachment.mutate(attId)}
            />
          </Section>

          <Section title="Historial" description="Cada acción queda registrada">
            {canManage && e.status !== 'closed' && (
              <NoteForm
                loading={actions.addNote.isPending}
                onSubmit={(note, reset) => actions.addNote.mutate(note, { onSuccess: reset })}
              />
            )}
            <HistoryTimeline history={e.history} />
          </Section>
        </div>

        <DetailSidebar escalation={e} assignedName={assignedName} />
      </m.div>

      <ResolveDialog
        open={dialog === 'resolve'}
        onOpenChange={(o) => !o && setDialog(null)}
        botPaused={e.conversation?.botPaused ?? false}
        hasConversation={Boolean(e.conversation)}
        loading={actions.resolve.isPending}
        onSubmit={(v) =>
          actions.resolve.mutate(
            {
              resolutionNotes: v.resolutionNotes,
              reactivateBot: v.reactivateBot,
              conversationId: e.conversation?.id ?? null,
            },
            { onSuccess: () => setDialog(null) },
          )
        }
      />
      <NoteDialog
        open={dialog === 'close'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Cerrar escalación"
        description="La escalación pasará al historial cerrado. Podrás reabrirla si hace falta."
        label="Nota de cierre"
        placeholder="Ej.: Cliente satisfecho, caso cerrado."
        submitLabel="Cerrar escalación"
        loading={actions.close.isPending}
        onSubmit={(text) => actions.close.mutate(text, { onSuccess: () => setDialog(null) })}
      />
      <NoteDialog
        open={dialog === 'reopen'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Reabrir escalación"
        description="Volverá a la pestaña de abiertas para que alguien del equipo la tome."
        label="Motivo"
        placeholder="Ej.: El cliente reporta que el problema volvió."
        submitLabel="Reabrir"
        loading={actions.reopen.isPending}
        onSubmit={(text) => actions.reopen.mutate(text, { onSuccess: () => setDialog(null) })}
      />
    </div>
  )
}
