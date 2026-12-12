import type { InboxItem } from '@inmobiliaria/contracts'
import { ArrowLeft, CheckCircle2, Headset, PanelRight, Search, Siren, X } from 'lucide-react'
import { useState } from 'react'
import { AssistantActivityBubble } from '@/components/shared/assistant-activity/activity-label'
import type { AssistantActivity } from '@/components/shared/assistant-activity/steps'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { EmployeeIaIcon, EmployeeIaPausedIcon } from '@/components/shared/employee-ia-icon'
import { NoPhoneNote } from '@/components/shared/no-phone-badge'
import { Button } from '@/components/ui/button'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { CHANNEL_LABEL } from '@/features/channels/channel-icon'
import { ResolveChatDialog } from '@/features/escalations/components/resolve-dialogs'
import { MessageThread } from '@/features/leads/components/message-thread'
import { botPauseReasonLabel } from '@/lib/pause-labels'
import { cn } from '@/lib/utils'
import { TeamMemberNote } from '../copilot/team-member-note'
import { leadLabel, PROVIDER_LABEL, timeLeft, windowCopy } from '../labels'
import { ComposerOrSelection } from '../messages/selection-bar'
import { StarredButton } from '../messages/starred-sheet'
import { InboxThreadProvider } from '../messages/thread-provider'
import { TypingLabel, type TypingState, useAssistantTyping, useTyping } from '../typing'
import { AiReplyBanner } from './ai-reply-banner'
import { AssistantSwitch } from './assistant-switch'
import { EscToClose } from './esc-to-close'
import { InboxComposer } from './inbox-composer'
import { SpamBanner } from './spam-banner'

/*
 * Conversación abierta: cabecera (cliente → su perfil, canal y vía, interruptor del asistente,
 * buscar en el chat), estado del asistente y de la ventana de 24 h, historial virtualizado de
 * leads (`MessageThread`, importado, no copiado) y compositor. solo tocó la cabecera.
 */

const TONE = {
  ok: 'bg-success',
  warn: 'bg-warning',
  closed: 'bg-muted-foreground/60',
} as const

export function InboxConversation({
  item,
  canWrite,
  onBack,
  onOpenPanel,
  panelOpen,
  onClosePanel,
}: {
  item: InboxItem
  canWrite: boolean
  /** Cierra el chat (volver a la lista en celular; botón ✕ y Esc en escritorio). */
  onBack: () => void
  /** Abre el perfil del contacto o la búsqueda dentro del chat (panel lateral). */
  onOpenPanel: (mode: 'profile' | 'search') => void
  /** El panel lateral ya está abierto (no se repite el botón del perfil). */
  panelOpen: boolean
  /** Cierra el panel lateral (Esc lo cierra antes que el chat). */
  onClosePanel?: () => void
}) {
  const me = useSession()?.user.id
  const mine = item.takenBy?.id === me
  const copy = windowCopy(item)
  const name = leadLabel(item)
  const typing = useTyping(item.conversationId)
  const assistant = useAssistantTyping(item.conversationId)

  return (
    <section
      aria-label={`Conversación con ${name}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex items-center gap-2 border-b bg-card/80 px-2 py-2 backdrop-blur sm:gap-3 sm:px-4">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0 md:hidden"
          onClick={onBack}
          aria-label="Volver a la lista"
        >
          <ArrowLeft />
        </Button>
        {/* Clic en el contacto = su perfil (como WhatsApp). */}
        <button
          type="button"
          onClick={() => onOpenPanel('profile')}
          aria-label={`Ver el perfil de ${name}`}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="flex shrink-0 max-sm:hidden">
            <ContactAvatar contact={item.lead} />
          </span>
          <span className="grid min-w-0 flex-1">
            <span className="truncate font-display font-semibold leading-tight">{name}</span>
            <span
              className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs"
              aria-live="polite"
            >
              {!typing && !item.lead.phone && !item.lead.isContact && <NoPhoneNote />}
              <span className="truncate">
                {typing ? (
                  <TypingLabel state={typing} />
                ) : (
                  <>
                    {CHANNEL_LABEL[item.lead.channel]}
                    {item.route ? ` · ${PROVIDER_LABEL[item.route.provider]}` : ''}
                    {item.blocked ? ' · Bloqueado' : ''}
                    {item.status === 'closed' ? ' · Cerrada' : ''}
                  </>
                )}
              </span>
            </span>
          </span>
        </button>
        {canWrite && <AssistantSwitch item={item} />}
        <SimpleTooltip label="Buscar en el chat">
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            onClick={() => onOpenPanel('search')}
            aria-label="Buscar en el chat"
          >
            <Search />
          </Button>
        </SimpleTooltip>
        {!panelOpen && (
          <SimpleTooltip label="Perfil del contacto">
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 max-sm:hidden"
              onClick={() => onOpenPanel('profile')}
              aria-label="Ver el perfil del contacto"
            >
              <PanelRight />
            </Button>
          </SimpleTooltip>
        )}
        <SimpleTooltip label="Cerrar chat (Esc)">
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 max-md:hidden"
            onClick={onBack}
            aria-label="Cerrar chat"
          >
            <X />
          </Button>
        </SimpleTooltip>
      </header>

      {/* Vía, capacidades, respuesta/edición, reenviar y visor de multimedia. */}
      <InboxThreadProvider key={item.conversationId} item={item} canWrite={canWrite}>
        <EscToClose panelOpen={panelOpen} onClosePanel={onClosePanel} onClose={onBack} />
        <StatusStrip item={item} mine={mine} window={copy} />
        {/* Marcado como spam: el motivo y «No es spam». */}
        <SpamBanner item={item} canWrite={canWrite} />
        {/* El cliente también es del equipo (solo administradores). */}
        <TeamMemberNote item={item} />

        <MessageThread
          key={item.conversationId}
          conversationId={item.conversationId}
          channel={item.lead.channel}
          footer={
            typing || assistant ? (
              <ThreadActivity customer={typing} assistant={assistant} />
            ) : undefined
          }
        />

        {/* La IA no respondió el último mensaje del cliente → «Responder con IA». */}
        <AiReplyBanner item={item} canWrite={canWrite} />

        {/* Con mensajes seleccionados, la barra de selección reemplaza la caja. */}
        <ComposerOrSelection>
          <InboxComposer item={item} canWrite={canWrite} />
        </ComposerOrSelection>
      </InboxThreadProvider>
    </section>
  )
}

function StatusStrip({
  item,
  mine,
  window,
}: {
  item: InboxItem
  mine: boolean
  window: ReturnType<typeof windowCopy>
}) {
  const calm = !item.botPaused && !item.escalated && !item.takenBy
  const { can } = usePermissions()
  const [resolving, setResolving] = useState(false)
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-1.5 text-xs',
        calm ? 'bg-success/6 dark:bg-success/10' : 'bg-warning/8 dark:bg-warning/10',
      )}
    >
      {calm && (
        <span className="inline-flex items-center gap-1.5 text-success">
          <EmployeeIaIcon className="size-3.5" aria-hidden="true" />
          El Empleado IA está respondiendo
        </span>
      )}
      {item.takenBy ? (
        <span className="inline-flex items-center gap-1.5 font-medium text-primary">
          <Headset className="size-3.5" aria-hidden="true" />
          {mine ? 'La atiendes tú: el Empleado IA no responde' : `La atiende ${item.takenBy.name}`}
        </span>
      ) : (
        item.botPaused && (
          <span className="inline-flex items-center gap-1.5 text-warning-foreground dark:text-warning">
            <EmployeeIaPausedIcon className="size-3.5" aria-hidden="true" />
            Empleado IA en pausa
            {item.botPausedReason ? ` · ${botPauseReasonLabel(item.botPausedReason)}` : ''}
          </span>
        )
      )}
      {item.escalated && (
        <span className="inline-flex items-center gap-1.5 font-medium text-destructive">
          <Siren className="size-3.5" aria-hidden="true" />
          Escalada a una persona
        </span>
      )}
      {item.escalated && can('escalations:manage') && (
        <>
          <Button
            variant="outline"
            size="sm"
            className="h-6 px-2"
            onClick={() => setResolving(true)}
          >
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
            Marcar como resuelta
          </Button>
          {resolving && (
            <ResolveChatDialog
              leadId={item.lead.id}
              conversationId={item.conversationId}
              botPaused={item.botPaused}
              open
              onOpenChange={setResolving}
            />
          )}
        </>
      )}
      <span className="ml-auto inline-flex items-center gap-2 text-muted-foreground">
        <StarredButton />
      </span>
      <span
        className="inline-flex items-center gap-1.5 text-muted-foreground"
        title={window.detail}
      >
        <span className={cn('size-1.5 rounded-full', TONE[window.tone])} aria-hidden="true" />
        {window.title}
        {item.window.action === 'reply' && item.window.closesAt
          ? ` · cierra en ${timeLeft(item.window.closesAt)}`
          : ''}
      </span>
    </div>
  )
}

/**
 * Bajo el último mensaje, lo que pasa AHORA: el cliente escribiendo (a la izquierda) y el
 * Empleado IA pensando, con su paso, o escribiendo (a la derecha). Interno: no se envía a nadie.
 */
function ThreadActivity({
  customer,
  assistant,
}: {
  customer: TypingState | null
  assistant: AssistantActivity | null
}) {
  return (
    <div className="grid gap-1.5">
      {customer && (
        <div className="flex justify-start">
          <p
            role="status"
            className="inline-flex items-center rounded-2xl rounded-bl-md border bg-card px-3 py-1.5 text-xs"
          >
            <TypingLabel state={customer} />
          </p>
        </div>
      )}
      {assistant && <AssistantActivityBubble activity={assistant} side="end" />}
    </div>
  )
}
