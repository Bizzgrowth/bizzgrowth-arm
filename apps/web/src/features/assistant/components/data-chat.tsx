import { ArrowUpRight, TriangleAlert } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { type RefObject, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import type { DataChatState } from '../use-data-chat'
import { ChatComposer } from './chat-composer'
import { AssistantAvatar, Bubble, MessageBubble, TypingIndicator } from './chat-message'

export const WELCOME =
  'Soy tu asistente de datos. Pregúntame por leads, citas, propiedades o escalaciones y te respondo con cifras reales de tu inmobiliaria.'

function AvailabilityNotice({
  availability,
  onRetry,
}: {
  availability: DataChatState['availability']
  onRetry: () => void
}) {
  if (availability === 'ok') return null
  const notConfigured = availability === 'not_configured'
  return (
    <div role="status" className="flex items-start gap-3 border-b bg-warning/12 px-4 py-3 text-sm">
      <TriangleAlert
        className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning"
        aria-hidden="true"
      />
      <div className="grid min-w-0 gap-0.5">
        <span className="font-medium">
          {notConfigured ? 'IA no configurada' : 'IA no disponible'}
        </span>
        <span className="text-muted-foreground text-xs">
          {notConfigured
            ? 'Un administrador puede activarla en Conectores › Integraciones.'
            : 'El servicio respondió con un error temporal.'}
        </span>
      </div>
      <Button variant="ghost" size="sm" className="-my-1 ml-auto shrink-0" onClick={onRetry}>
        Reintentar
      </Button>
    </div>
  )
}

function EmptyState({
  name,
  suggestions,
  context,
  disabled,
  onAsk,
}: {
  name?: string
  suggestions: readonly string[]
  context?: string
  disabled: boolean
  onAsk: (text: string) => void
}) {
  return (
    <div className="grid gap-5 pt-1">
      <div className="grid justify-items-start gap-3">
        <AssistantAvatar className="size-10 [&_svg]:size-5" />
        <div className="grid gap-1">
          <p className="font-display font-semibold text-lg leading-tight">
            {name ? `Hola, ${name}` : 'Hola'}. ¿Qué quieres saber?
          </p>
          <p className="text-muted-foreground text-sm">{WELCOME}</p>
        </div>
      </div>
      {!disabled && (
        <div className="grid gap-2">
          <p className="font-medium text-muted-foreground text-xs">
            {context ? `Sugerencias para ${context}` : 'Sugerencias'}
          </p>
          <ul className="grid gap-1.5">
            {suggestions.map((s) => (
              <li key={s}>
                <button
                  type="button"
                  onClick={() => onAsk(s)}
                  className="group flex w-full items-center justify-between gap-3 rounded-xl border bg-card px-3 py-2 text-left text-sm shadow-xs outline-none transition-[border-color,background-color] duration-150 hover:border-primary/40 hover:bg-primary/5 focus-visible:ring-[3px] focus-visible:ring-ring/30"
                >
                  {s}
                  <ArrowUpRight
                    className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/**
 * Cuerpo del chat de datos (text-to-SQL seguro en la API): aviso de disponibilidad, hilo con
 * respuestas, tablas y SQL plegable, sugerencias según la página y el campo de la pregunta.
 * Las respuestas nuevas se anuncian a lectores de pantalla en una región `aria-live` aparte.
 */
export function DataChat({
  chat,
  open,
  name,
  suggestions,
  context,
  inputRef,
}: {
  chat: DataChatState
  /** La ventana está visible (al abrirse, el hilo baja al último mensaje). */
  open: boolean
  name?: string
  suggestions: readonly string[]
  context?: string
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const disabled = chat.availability !== 'ok'
  const empty = chat.messages.length === 0 && !chat.historyError
  const last = chat.messages.at(-1)
  const announcement = last?.role === 'assistant' ? `Asistente: ${last.content}` : ''

  // biome-ignore lint/correctness/useExhaustiveDependencies: baja al llegar mensajes
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [chat.messages.length, chat.pending])

  useEffect(() => {
    const el = scrollRef.current
    if (open && el) el.scrollTop = el.scrollHeight
  }, [open])

  const ask = (text: string) => {
    chat.ask(text)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AvailabilityNotice availability={chat.availability} onRetry={chat.retryAvailability} />

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-width:thin] sm:px-5"
        aria-busy={chat.pending || undefined}
      >
        {chat.loadingHistory ? (
          <div className="grid gap-3" aria-hidden="true">
            <span className="skeleton-surface h-14 w-4/5 rounded-2xl" />
            <span className="skeleton-surface h-9 w-1/2 justify-self-end rounded-2xl" />
            <span className="skeleton-surface h-20 w-4/5 rounded-2xl" />
          </div>
        ) : empty ? (
          <EmptyState
            name={name}
            suggestions={suggestions}
            context={context}
            disabled={disabled}
            onAsk={ask}
          />
        ) : (
          <ol className="grid gap-4" aria-label="Conversación con el asistente">
            {chat.historyError && (
              <Bubble from="assistant" error content={chat.historyError.message} />
            )}
            <AnimatePresence initial={false}>
              {chat.messages.map((msg) => (
                <m.li
                  key={msg.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                  className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
                >
                  <MessageBubble message={msg} />
                </m.li>
              ))}
              {chat.pending && (
                <m.li
                  key="typing"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="flex"
                >
                  <TypingIndicator />
                </m.li>
              )}
            </AnimatePresence>
          </ol>
        )}
      </div>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>

      <div className="border-t bg-card px-3 pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-4">
        <ChatComposer
          onSend={chat.ask}
          disabled={disabled}
          pending={chat.pending}
          inputRef={inputRef}
          placeholder={disabled ? 'La IA no está disponible' : 'Pregunta por tus datos…'}
        />
      </div>
    </div>
  )
}
