import type { LeadChannel, LeadDetail, RealtimeEvent } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageCircle, Send } from 'lucide-react'
import { type KeyboardEvent, useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { CHANNEL_LABEL, ChannelIcon } from '@/features/channels/channel-icon'
import { APP_TIMEZONE } from '@/features/properties/format'
import { useEventBus } from '@/lib/event-bus'
import { CONVERSATION_STATUS_LABELS, label } from '@/lib/labels'
import { botPauseReasonLabel } from '@/lib/pause-labels'
import { refreshNewestMessages } from '../messages-cache'
import { useBotToggle, useSendMessage } from '../mutations'
import { leadConversationsQuery, leadKeys, whatsappChannelsQuery } from '../queries'
import { MessageThread, ThreadSkeleton } from './message-thread'

const startedLabel = new Intl.DateTimeFormat('es-CO', {
  timeZone: APP_TIMEZONE,
  day: 'numeric',
  month: 'short',
})

/**
 * Conversación del lead por su canal (WhatsApp, Instagram o Messenger): historial, control del
 * bot y respuesta manual (sale por el canal del lead).
 */
export function ConversationPanel({ lead, canWrite }: { lead: LeadDetail; canWrite: boolean }) {
  const qc = useQueryClient()
  const conversations = useQuery(leadConversationsQuery(lead.id))
  // Un cliente con varias conversaciones (p. ej. unido desde otro canal) puede revisar
  // cualquiera; por defecto, la más reciente.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const list = conversations.data ?? []
  const conversation = list.find((c) => c.id === selectedId) ?? list[0]
  const botPaused = conversation?.botPaused ?? lead.botPaused
  const toggle = useBotToggle(lead.id)
  const [confirmPause, setConfirmPause] = useState(false)
  const switchId = useId()

  // Mensajes y cambios de la conversación en tiempo real (SSE).
  useEventBus<RealtimeEvent>({
    events: ['message.created', 'conversation.updated'],
    onEvent: ({ data }) => {
      if (typeof data !== 'object' || data === null || !('data' in data)) return
      if (!('leadId' in data.data) || data.data.leadId !== lead.id) return
      void qc.invalidateQueries({ queryKey: leadKeys.conversations(lead.id) })
      // Solo la página más reciente: invalidar recargaba todo el historial leído.
      if (conversation) void refreshNewestMessages(qc, conversation.id)
    },
  })

  return (
    <Card className="flex h-[min(42rem,calc(100dvh-10rem))] min-h-[28rem] flex-col gap-0 overflow-hidden py-0">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <ChannelIcon channel={lead.channel} />
          <h2 className="font-display font-semibold">
            Conversación <span className="sr-only">por {CHANNEL_LABEL[lead.channel]}</span>
          </h2>
          {conversation && (
            <Badge variant={conversation.status === 'escalated' ? 'destructive' : 'secondary'}>
              {label(CONVERSATION_STATUS_LABELS, conversation.status)}
            </Badge>
          )}
          {list.length > 1 && conversation && (
            <Select value={conversation.id} onValueChange={setSelectedId}>
              <SelectTrigger size="sm" className="w-auto max-w-[14rem]" aria-label="Conversación">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {list.map((c, i) => (
                  <SelectItem key={c.id} value={c.id}>
                    {i === 0
                      ? 'Más reciente'
                      : `Desde el ${startedLabel.format(new Date(c.startedAt))}`}
                    {` · ${c.messageCount} ${c.messageCount === 1 ? 'mensaje' : 'mensajes'}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        {canWrite && conversation && conversation.status !== 'closed' && (
          <div className="flex items-center gap-2">
            <label htmlFor={switchId} className="flex items-center gap-1.5 text-sm">
              <EmployeeIaIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              {botPaused ? 'Empleado IA en pausa' : 'Empleado IA activo'}
            </label>
            <Switch
              id={switchId}
              checked={!botPaused}
              disabled={toggle.isPending}
              onCheckedChange={(active) => {
                if (active) toggle.mutate({ paused: false })
                else setConfirmPause(true)
              }}
            />
          </div>
        )}
      </header>
      {botPaused && conversation?.botPausedReason && (
        <p className="border-b bg-warning/10 px-4 py-1.5 text-warning-foreground text-xs dark:text-warning">
          El Empleado IA no responderá a este lead · motivo:{' '}
          {botPauseReasonLabel(conversation.botPausedReason)}
        </p>
      )}

      {conversations.isPending ? (
        <ThreadSkeleton />
      ) : conversation ? (
        <MessageThread conversationId={conversation.id} channel={lead.channel} />
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            icon={MessageCircle}
            title="Sin conversación"
            description={`Este lead aún no ha escrito por ${CHANNEL_LABEL[lead.channel]}.`}
          />
        </div>
      )}

      {canWrite && conversation && conversation.status !== 'closed' && (
        <ReplyBox leadId={lead.id} conversationId={conversation.id} channel={lead.channel} />
      )}

      <ConfirmDialog
        open={confirmPause}
        onOpenChange={setConfirmPause}
        title="Pausar el Empleado IA"
        description="El Empleado IA dejará de responder a este lead hasta que lo reanudes."
        confirmLabel="Pausar Empleado IA"
        loading={toggle.isPending}
        reason={{ label: 'Motivo', placeholder: 'Ej. lo atiende un asesor', maxLength: 200 }}
        onConfirm={(reason) =>
          toggle.mutate(
            { paused: true, reason: reason || 'manual' },
            { onSettled: () => setConfirmPause(false) },
          )
        }
      />
    </Card>
  )
}

function ReplyBox({
  leadId,
  conversationId,
  channel,
}: {
  leadId: string
  conversationId: string
  channel: LeadChannel
}) {
  const [text, setText] = useState('')
  const send = useSendMessage(leadId, conversationId)
  const channels = useQuery(whatsappChannelsQuery())
  const channelName = CHANNEL_LABEL[channel]
  // Si no se pudo consultar el canal, no se bloquea: la API responderá con el error real.
  const noChannel =
    channels.isSuccess &&
    !channels.data.some((c) => c.status === 'connected' && c.channelType === channel)

  const submit = () => {
    const content = text.trim()
    if (!content || noChannel) return
    setText('')
    send.mutate(content, { onError: () => setText(content) })
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  const box = (
    <div className="flex items-end gap-2 border-t bg-card p-3">
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
        rows={1}
        maxLength={4096}
        disabled={noChannel}
        placeholder={noChannel ? `Sin canal de ${channelName} conectado` : 'Escribe una respuesta…'}
        aria-label="Respuesta manual"
        className="max-h-40 min-h-10 resize-none"
      />
      <Button
        size="icon"
        onClick={submit}
        disabled={noChannel || !text.trim()}
        aria-label="Enviar mensaje"
      >
        <Send />
      </Button>
    </div>
  )

  return (
    <div>
      {noChannel ? (
        <SimpleTooltip label={`Conecta ${channelName} en Conectores › Canales`}>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: el tooltip necesita foco en un contenedor deshabilitado */}
          <div tabIndex={0}>{box}</div>
        </SimpleTooltip>
      ) : (
        box
      )}
      <p className="sr-only" aria-live="polite">
        {send.isPending ? 'Enviando mensaje' : ''}
      </p>
      <p className="px-3 pb-2 text-muted-foreground text-[0.6875rem]">
        Enter envía · Mayús+Enter salto de línea · responder pausa el Empleado IA
        {channel !== 'whatsapp' &&
          ` · ${channelName}: pasadas 24 h desde su último mensaje solo responde un asesor (hasta 7 días)`}
      </p>
    </div>
  )
}
