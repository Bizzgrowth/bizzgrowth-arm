import { useQuery } from '@tanstack/react-query'
import { Ban, MessageCircleOff } from 'lucide-react'
import { m } from 'motion/react'
import { useEffect, useRef } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { formatTime } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { cn } from '@/lib/utils'
import { staggerContainer, staggerItem } from '@/motion/presets'
import { conversationExcerptQueryOptions } from '../api'

/** Últimos mensajes de la conversación de WhatsApp que originó la escalación. */
export function ConversationExcerpt({ conversationId }: { conversationId: string | null }) {
  const q = useQuery({
    ...conversationExcerptQueryOptions(conversationId ?? ''),
    enabled: Boolean(conversationId),
  })
  const listRef = useRef<HTMLOListElement>(null)
  // Muestra primero lo más reciente (abajo), como en WhatsApp.
  useEffect(() => {
    const el = listRef.current
    if (el && q.data) el.scrollTop = el.scrollHeight
  }, [q.data])

  if (!conversationId) {
    return (
      <p className="flex items-center gap-2 text-muted-foreground text-sm">
        <MessageCircleOff className="size-4" aria-hidden="true" />
        Esta escalación no tiene una conversación asociada.
      </p>
    )
  }
  if (q.isPending) {
    return (
      <div className="grid gap-3" aria-busy="true">
        {[60, 40, 70, 50].map((w, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            key={i}
            className={cn('skeleton-surface h-10 rounded-2xl', i % 2 ? 'justify-self-end' : '')}
            style={{ width: `${w}%` }}
          />
        ))}
      </div>
    )
  }
  if (q.isError) {
    return <QueryErrorState error={q.error} onRetry={() => void q.refetch()} className="py-6" />
  }
  const messages = q.data.items.filter((msg) => msg.role !== 'system')
  if (messages.length === 0) {
    return <p className="text-muted-foreground text-sm">La conversación aún no tiene mensajes.</p>
  }
  return (
    <m.ol
      ref={listRef}
      variants={staggerContainer(0.04)}
      initial="hidden"
      animate="visible"
      className="grid max-h-96 gap-2 overflow-y-auto rounded-xl bg-muted/40 p-3 outline-none [scrollbar-width:thin] focus-visible:ring-[3px] focus-visible:ring-ring/35"
      aria-label="Mensajes recientes"
      // Lista con desplazamiento propio: se recorre con el teclado (WCAG 2.1.1).
      tabIndex={0}
    >
      {messages.map((msg) => {
        const mine = msg.role === 'assistant'
        return (
          <m.li
            key={msg.id}
            variants={staggerItem}
            className={cn('flex', mine ? 'justify-end' : 'justify-start')}
          >
            <div
              className={cn(
                'max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-xs',
                mine
                  ? 'rounded-br-md bg-primary text-primary-foreground'
                  : 'rounded-bl-md border bg-card',
              )}
            >
              {mine && (
                <span className="mb-0.5 flex items-center gap-1 font-medium text-[0.6875rem] opacity-80">
                  <EmployeeIaIcon className="size-3" aria-hidden="true" />
                  Empleado IA
                </span>
              )}
              {msg.deletedAt && (
                <span className="mb-0.5 flex items-center gap-1 font-medium text-[0.6875rem] opacity-80">
                  <Ban className="size-3" aria-hidden="true" />
                  Mensaje eliminado
                </span>
              )}
              <p className={cn('whitespace-pre-wrap break-words', msg.deletedAt && 'opacity-75')}>
                {msg.content}
              </p>
              <time
                dateTime={msg.createdAt}
                className={cn(
                  'mt-0.5 block text-right text-[0.625rem]',
                  mine ? 'text-primary-foreground/85' : 'text-muted-foreground',
                )}
              >
                {formatTime(msg.createdAt)}
              </time>
            </div>
          </m.li>
        )
      })}
    </m.ol>
  )
}
