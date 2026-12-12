import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Eye, PanelRight, X } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { MessageThread } from '@/features/leads/components/message-thread'
import { usePageVisible } from '@/lib/use-page-visible'
import { cn } from '@/lib/utils'
import { EscToClose } from '../components/esc-to-close'
import { RichComposer } from '../composer/rich-composer'
import { ComposerOrSelection } from '../messages/selection-bar'
import { InboxThreadProvider } from '../messages/thread-provider'
import { cachedGroup, groupDetailQuery, useMarkGroupRead } from './api'
import { GroupAvatar, groupTitle } from './group-avatar'
import { groupAsItem } from './group-item'

/*
 * Chat de un GRUPO de WhatsApp en la Bandeja: cabecera del grupo (avatar, nombre y cuántos
 * participantes se conocen; clic = panel del grupo), el MISMO hilo de la Bandeja (cada burbuja con
 * el nombre y el avatar de quien escribió, fotos con visor, notas de voz con transcripción, citas,
 * separadores de fecha y la marca del copiloto) y el MISMO compositor: lo que se envía sale como la
 * línea al grupo y queda con el nombre de quien lo envió. Sin Empleado IA ni panel de lead.
 */

const shell = 'border-t bg-card/95 py-3 pr-[4.75rem] pl-3 backdrop-blur sm:pl-4 xl:pr-4'

export default function GroupConversation({
  conversationId,
  canWrite,
  onBack,
  onOpenPanel,
  panelOpen,
  onClosePanel,
}: {
  conversationId: string
  canWrite: boolean
  onBack: () => void
  onOpenPanel: () => void
  panelOpen: boolean
  onClosePanel?: () => void
}) {
  const qc = useQueryClient()
  const detail = useQuery(groupDetailQuery(conversationId))
  const listed = cachedGroup(qc, conversationId)
  const group = detail.data?.item ?? listed
  const name = group?.group.name ?? null
  const title = groupTitle(name)
  const item = useMemo(() => groupAsItem(conversationId, name), [conversationId, name])
  const people = detail.data?.participants.length ?? null

  // Leído solo si de verdad se está viendo (pestaña visible), como en los chats de clientes.
  const markRead = useMarkGroupRead()
  const visible = usePageVisible()
  const unread = listed?.unreadCount ?? 0
  const mark = markRead.mutate
  // biome-ignore lint/correctness/useExhaustiveDependencies: al abrir, al llegar algo y al volver
  useEffect(() => {
    if (visible) mark(conversationId)
  }, [conversationId, unread > 0, visible, mark])

  return (
    <section aria-label={`Grupo ${title}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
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
        <button
          type="button"
          onClick={onOpenPanel}
          aria-label={`Ver la información del grupo ${title}`}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="flex shrink-0 max-sm:hidden">
            <GroupAvatar id={group?.group.id ?? conversationId} name={name} />
          </span>
          <span className="grid min-w-0 flex-1">
            <span className="truncate font-display font-semibold leading-tight">{title}</span>
            <span className="truncate text-muted-foreground text-xs">
              Grupo de WhatsApp
              {people !== null
                ? ` · ${people === 1 ? '1 participante conocido' : `${people} participantes conocidos`}`
                : ''}
            </span>
          </span>
        </button>
        {!panelOpen && (
          <SimpleTooltip label="Información del grupo">
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 max-sm:hidden"
              onClick={onOpenPanel}
              aria-label="Ver la información del grupo"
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

      <InboxThreadProvider key={conversationId} item={item} canWrite={canWrite} group>
        <EscToClose panelOpen={panelOpen} onClosePanel={onClosePanel} onClose={onBack} />
        <p className="border-b bg-muted/40 px-4 py-1.5 text-muted-foreground text-xs">
          Chat del equipo: el Empleado IA no lee ni responde los grupos.
          {canWrite ? ' Lo que escribas aquí sale como la línea.' : ''}
        </p>
        <MessageThread key={conversationId} conversationId={conversationId} channel="whatsapp" />
        <ComposerOrSelection>
          {canWrite ? (
            <div className={shell}>
              <RichComposer item={item} reopen={false} />
            </div>
          ) : (
            <div className={cn(shell, 'flex items-center gap-2 text-muted-foreground text-sm')}>
              <Eye className="size-4 shrink-0" aria-hidden="true" />
              Solo lectura: puedes ver el grupo, pero no escribir.
            </div>
          )}
        </ComposerOrSelection>
      </InboxThreadProvider>
    </section>
  )
}
