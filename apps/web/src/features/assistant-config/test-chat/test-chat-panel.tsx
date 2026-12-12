import type { AssistantTestTarget } from '@inmobiliaria/contracts'
import { ChevronDown, FlaskConical, Mic, RotateCcw, SendHorizonal, Sparkles } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useEffect, useId, useRef, useState } from 'react'
import { AssistantActivityBubble } from '@/components/shared/assistant-activity/activity-label'
import { TurnTrace } from '@/components/shared/assistant-activity/turn-trace'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { TraceView } from './trace-view'
import { useTestChat } from './use-test-chat'
import { VoiceBubble } from './voice-bubble'

export interface TargetOption {
  value: AssistantTestTarget
  label: string
}

const SUGGESTIONS = [
  'Hola, busco apartamento en arriendo en Laureles',
  '¿Me pueden hacer un descuento?',
  'Quiero visitarlo el sábado en la tarde',
]

/**
 * Chat de prueba: conversa con el borrador, la publicada o una versión elegida, sin enviar nada
 * a ningún cliente. `compact` (al lado del lienzo) muestra la traza plegada bajo cada respuesta;
 * en la pestaña Probar la traza va en su propia columna (`onSelect`).
 */
export function TestChatPanel({
  options,
  compact = false,
  className,
}: {
  options: TargetOption[]
  compact?: boolean
  className?: string
}) {
  const chat = useTestChat()
  const [text, setText] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const inputId = useId()
  const count = chat.messages.length
  // biome-ignore lint/correctness/useExhaustiveDependencies: baja al último mensaje al llegar uno nuevo
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [count, chat.sending])

  const submit = () => {
    if (!text.trim() || chat.sending) return
    void chat.send(text)
    setText('')
  }

  return (
    <section
      aria-label="Chat de prueba"
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-xs',
        className,
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary"
            aria-hidden="true"
          >
            <FlaskConical className="size-4" />
          </span>
          <div className="grid min-w-0">
            <h3 className="truncate font-semibold text-sm">Probar el Empleado IA</h3>
            <span className="truncate text-[0.7rem] text-muted-foreground">
              Nada se envía a clientes
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Select
            value={chat.target}
            onValueChange={(v) => chat.setTarget(v as AssistantTestTarget)}
          >
            <SelectTrigger
              size="sm"
              className="w-auto min-w-32"
              aria-label="Configuración a probar"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant={chat.forceVoice ? 'secondary' : 'ghost'}
            size="icon"
            className="size-8"
            aria-label="Probar con voz"
            aria-pressed={chat.forceVoice}
            title={
              chat.forceVoice
                ? 'Probando con voz: cada respuesta se dice en audio (gasta créditos)'
                : 'Probar con voz: oír cada respuesta en audio (gasta créditos)'
            }
            onClick={() => chat.setForceVoice(!chat.forceVoice)}
          >
            <Mic />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Reiniciar la conversación"
            title="Reiniciar la conversación"
            disabled={count === 0}
            onClick={() => void chat.reset()}
          >
            <RotateCcw />
          </Button>
        </div>
      </header>

      <div
        ref={listRef}
        className={cn(
          'grid min-h-0 flex-1 content-start gap-2.5 overflow-y-auto bg-muted/25 p-4',
          compact ? 'min-h-72' : 'min-h-96',
        )}
        aria-live="polite"
      >
        {count === 0 && !chat.sending && (
          <div className="grid gap-3 py-6 text-center">
            <Sparkles className="mx-auto size-6 text-primary/70" aria-hidden="true" />
            <p className="text-muted-foreground text-sm">Escribe como lo haría un cliente.</p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void chat.send(s)}
                  className="rounded-full border bg-card px-3 py-1.5 text-xs transition-colors hover:border-ring/40 hover:bg-accent"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        <AnimatePresence initial={false}>
          {chat.messages.map((msg) => (
            <m.div
              key={msg.id}
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.22 }}
              className={cn(
                'grid max-w-[85%] gap-1.5',
                msg.role === 'user' && 'ml-auto justify-items-end',
                msg.role === 'system' && 'mx-auto max-w-full',
              )}
            >
              {msg.role === 'system' ? (
                <p className="rounded-xl bg-muted px-3 py-2 text-center text-[0.72rem] text-muted-foreground">
                  {msg.text}
                </p>
              ) : (
                <>
                  {/* Lo que pensó va ARRIBA de la respuesta (como los chats de IA). */}
                  {msg.role === 'assistant' && (
                    <TurnTrace
                      trace={msg.result.turnTrace}
                      align="start"
                      className="max-w-full sm:max-w-full"
                    />
                  )}
                  <p
                    className={cn(
                      'whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm shadow-xs',
                      msg.role === 'user'
                        ? 'rounded-br-md bg-primary text-primary-foreground'
                        : 'rounded-bl-md border bg-card',
                    )}
                  >
                    {msg.text}
                  </p>
                </>
              )}
              {msg.role === 'assistant' && msg.result.voice && (
                <VoiceBubble voice={msg.result.voice} />
              )}
              {msg.role === 'assistant' && (
                <AssistantMeta id={msg.id} compact={compact} result={msg.result} />
              )}
            </m.div>
          ))}
        </AnimatePresence>
        {chat.sending && (
          // El MISMO indicador de la Bandeja: «Empleado IA está pensando…» con el paso.
          <AssistantActivityBubble activity={chat.activity ?? { state: 'thinking' }} side="start" />
        )}
        {chat.error && (
          <p
            role="alert"
            className="rounded-xl bg-destructive/10 px-3 py-2 font-medium text-destructive text-xs"
          >
            {chat.error}
          </p>
        )}
      </div>

      <form
        className="flex items-end gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          Mensaje de prueba
        </label>
        <Textarea
          id={inputId}
          rows={1}
          value={text}
          maxLength={2000}
          placeholder="Escribe un mensaje…"
          className="max-h-32 min-h-10 resize-none"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <Button
          type="submit"
          size="icon"
          aria-label="Enviar"
          disabled={!text.trim() || chat.sending}
        >
          <SendHorizonal />
        </Button>
      </form>
    </section>
  )
}

function AssistantMeta({
  id,
  compact,
  result,
}: {
  id: string
  compact: boolean
  result: Extract<
    ReturnType<typeof useTestChat>['messages'][number],
    { role: 'assistant' }
  >['result']
}) {
  const chat = useTestChat()
  const tools = result.trace.tools.length
  const summary = [
    tools ? `${tools} ${tools === 1 ? 'acción' : 'acciones'}` : 'sin acciones',
    result.trace.rag.chunks ? `${result.trace.rag.chunks} de tus documentos` : null,
    result.trace.wouldEscalate || result.fallback ? 'pasaría a un asesor' : null,
  ]
    .filter(Boolean)
    .join(' · ')
  if (compact) {
    return (
      <details className="group w-full">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-[0.7rem] text-muted-foreground hover:text-foreground ac-summary">
          Qué pasó: {summary}
          <ChevronDown
            className="size-3 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="mt-2 rounded-xl border bg-card p-3">
          <TraceView trace={result.trace} fallback={result.fallback} />
        </div>
      </details>
    )
  }
  const selected = chat.selectedId === id
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => chat.select(id)}
      className={cn(
        'w-fit rounded-full px-2 py-0.5 text-[0.7rem] transition-colors',
        selected ? 'bg-primary/12 text-primary' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      Qué pasó: {summary}
    </button>
  )
}
