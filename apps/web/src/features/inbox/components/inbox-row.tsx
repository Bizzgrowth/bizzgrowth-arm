import type { InboxItem } from '@inmobiliaria/contracts'
import {
  Archive,
  Ban,
  Check,
  CheckCheck,
  CircleAlert,
  Clock,
  Headset,
  Hourglass,
  Pin,
  ShieldAlert,
  Siren,
} from 'lucide-react'
import { memo } from 'react'
import { AssistantActivityLabel } from '@/components/shared/assistant-activity/activity-label'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { EmployeeIaPausedIcon } from '@/components/shared/employee-ia-icon'
import { cn } from '@/lib/utils'
import { leadLabel, listTime } from '../labels'
import { TypingLabel, useAssistantTyping, useTyping } from '../typing'
import { LabelDot } from './label-dot'

/*
 * Fila de la bandeja (como WhatsApp Business / Front): avatar con el canal, nombre, hora, vista
 * previa con el autor y el estado de entrega, punto de "sin leer" e insignias (asistente en pausa,
 * escalada, atendida por). Botón nativo: se recorre con Tab y se abre con Enter/Espacio. Su menú
 * (flechita, clic derecho, pulsación larga, tecla Menú) lo pone `ChatRow` (`row-menu.tsx`).
 */

function DeliveryIcon({ status }: { status: string | null }) {
  if (status === 'failed')
    return <CircleAlert className="size-3.5 shrink-0 text-destructive" aria-label="No entregado" />
  if (status === 'pending')
    return <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Enviando" />
  // Como en el hilo (`DeliveryTicks`): ✓✓ gris entregado, ✓✓ azul leído.
  if (status === 'read')
    return <CheckCheck className="size-3.5 shrink-0 text-info" aria-label="Leído" />
  if (status === 'delivered')
    return <CheckCheck className="size-3.5 shrink-0 text-muted-foreground" aria-label="Entregado" />
  if (status === 'sent')
    return <Check className="size-3.5 shrink-0 text-muted-foreground" aria-label="Enviado" />
  return null
}

/** Los salientes (asistente o asesor) se distinguen por el estado de entrega, como en WhatsApp. */
function previewPrefix(item: InboxItem): string {
  return item.lastMessage?.role === 'system' ? 'Aviso: ' : ''
}

export const InboxRow = memo(function InboxRow({
  item,
  selected,
  onOpen,
}: {
  item: InboxItem
  selected: boolean
  onOpen: (item: InboxItem) => void
}) {
  const name = leadLabel(item)
  const last = item.lastMessage
  const typing = useTyping(item.conversationId)
  // «Empleado IA está pensando…» (interno; el del cliente tiene prioridad).
  const assistant = useAssistantTyping(item.conversationId)
  return (
    <div className="group/row relative">
      <button
        type="button"
        onClick={() => onOpen(item)}
        aria-current={selected ? 'true' : undefined}
        data-inbox-row={item.conversationId}
        className={cn(
          'group relative flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors duration-150',
          'hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring/50',
          selected && 'bg-primary/8 hover:bg-primary/10 dark:bg-primary/14',
        )}
      >
        {selected && (
          <span
            aria-hidden="true"
            className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary"
          />
        )}
        <ContactAvatar contact={item.lead} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              className={cn(
                'truncate text-[0.9375rem] leading-tight',
                item.unread ? 'font-semibold text-foreground' : 'font-medium text-foreground/90',
              )}
            >
              {name}
            </span>
            {item.pinned && (
              <Pin
                className="size-3.5 shrink-0 rotate-45 text-muted-foreground"
                aria-label="Fijado"
              />
            )}
            {last && (
              <time
                dateTime={last.at}
                className={cn(
                  'ml-auto shrink-0 text-xs tabular-nums',
                  item.unread ? 'font-semibold text-primary' : 'text-muted-foreground',
                )}
              >
                {listTime(last.at)}
              </time>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1.5">
            {last?.role === 'assistant' && <DeliveryIcon status={last.deliveryStatus} />}
            <span
              className={cn(
                'truncate text-sm',
                item.unread ? 'text-foreground/85' : 'text-muted-foreground',
              )}
            >
              {typing ? (
                <TypingLabel state={typing} />
              ) : assistant ? (
                <AssistantActivityLabel activity={assistant} />
              ) : last ? (
                `${previewPrefix(item)}${last.preview}`
              ) : (
                'Sin mensajes'
              )}
            </span>
            {item.unread && (
              <span className="ml-auto size-2.5 shrink-0 rounded-full bg-primary shadow-[0_0_0_3px] shadow-primary/15">
                <span className="sr-only">Sin leer</span>
              </span>
            )}
          </span>
          {(item.escalated ||
            item.status === 'closed' ||
            item.botPaused ||
            item.takenBy ||
            item.blocked ||
            item.lead.isContact ||
            item.labels.length > 0) && (
            <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
              {item.lead.isContact && (
                <span
                  title="Se registra como lead cuando responda"
                  className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-medium text-[0.6875rem] text-muted-foreground"
                >
                  <Hourglass className="size-3" aria-hidden="true" />
                  Contacto · aún no responde
                </span>
              )}
              {item.status === 'closed' && (
                <span
                  title="Sin mensajes por un tiempo; se reabre sola cuando alguien escribe"
                  className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-medium text-[0.6875rem] text-muted-foreground"
                >
                  <Archive className="size-3" aria-hidden="true" />
                  Cerrada
                </span>
              )}
              {item.blocked && (
                <span className="inline-flex items-center gap-1 rounded-md bg-destructive/10 px-1.5 py-0.5 font-medium text-[0.6875rem] text-destructive">
                  <Ban className="size-3" aria-hidden="true" />
                  Bloqueado
                </span>
              )}
              {item.spam && (
                <span
                  title={item.spam.detail || 'Marcado como spam'}
                  className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-medium text-[0.6875rem] text-muted-foreground"
                >
                  <ShieldAlert className="size-3" aria-hidden="true" />
                  Spam
                </span>
              )}
              {item.labels.slice(0, 3).map((l) => (
                <span
                  key={l.id}
                  className="inline-flex max-w-28 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground"
                >
                  <LabelDot color={l.color} className="size-2" />
                  <span className="truncate">{l.name}</span>
                </span>
              ))}
              {item.escalated && (
                <span className="inline-flex items-center gap-1 rounded-md bg-destructive/10 px-1.5 py-0.5 font-medium text-[0.6875rem] text-destructive dark:bg-destructive/18">
                  <Siren className="size-3" aria-hidden="true" />
                  Escalada
                </span>
              )}
              {item.takenBy ? (
                <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-[0.6875rem] text-primary dark:bg-primary/16">
                  <Headset className="size-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">Atiende {item.takenBy.name.split(' ')[0]}</span>
                </span>
              ) : (
                item.botPaused &&
                !item.spam && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-warning/18 px-1.5 py-0.5 font-medium text-[0.6875rem] text-warning-foreground dark:text-warning">
                    <EmployeeIaPausedIcon className="size-3" aria-hidden="true" />
                    Empleado IA en pausa
                  </span>
                )
              )}
            </span>
          )}
        </span>
      </button>
    </div>
  )
})
