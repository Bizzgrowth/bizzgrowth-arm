import { ArrowUp, Loader2 } from 'lucide-react'
import { type FormEvent, type RefObject, useId, useLayoutEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { CHAT_MAX_LEN } from '../use-data-chat'

/** A partir de aquí se muestra el contador de caracteres. */
const COUNTER_FROM = Math.floor(CHAT_MAX_LEN * 0.8)
const MAX_HEIGHT = 160

const supportsFieldSizing =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('field-sizing', 'content')
    : false

/**
 * Campo de la pregunta: crece con el texto (hasta 160 px), Enter envía y Shift+Enter hace salto
 * de línea, contador cerca del límite. El texto vive aquí (no en el layout): escribir solo
 * re-renderiza este componente y no se pierde al cerrar la ventana ni al navegar.
 */
export function ChatComposer({
  onSend,
  disabled,
  pending,
  placeholder,
  inputRef,
}: {
  onSend: (text: string) => boolean
  disabled: boolean
  pending: boolean
  placeholder: string
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const [value, setValue] = useState('')
  const inputId = useId()
  const counterId = useId()

  // Respaldo del auto-crecimiento para navegadores sin `field-sizing` (Firefox, Safari < 18).
  // biome-ignore lint/correctness/useExhaustiveDependencies: se recalcula al cambiar el texto
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el || supportsFieldSizing) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [value, inputRef])

  const submit = () => {
    if (onSend(value)) setValue('')
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    submit()
  }

  const showCounter = value.length >= COUNTER_FROM
  const canSend = !disabled && !pending && value.trim().length > 0

  return (
    <form onSubmit={onSubmit} className="grid gap-1">
      <div
        className={cn(
          'flex items-end gap-2 rounded-2xl border bg-background p-1.5 pl-3.5 shadow-xs transition-[border-color,box-shadow] duration-150',
          'focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20',
          disabled && 'opacity-70',
        )}
      >
        <label htmlFor={inputId} className="sr-only">
          Pregunta para el asistente de datos
        </label>
        <textarea
          ref={inputRef}
          id={inputId}
          value={value}
          onChange={(e) => setValue(e.target.value.slice(0, CHAT_MAX_LEN))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          placeholder={placeholder}
          rows={1}
          maxLength={CHAT_MAX_LEN}
          disabled={disabled}
          enterKeyHint="send"
          aria-describedby={showCounter ? counterId : undefined}
          className="field-sizing-content max-h-40 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
        <button
          type="submit"
          disabled={!canSend}
          aria-label="Enviar pregunta"
          className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-xs outline-none transition-[background-color,opacity,scale] duration-150 hover:bg-primary/90 focus-visible:ring-[3px] focus-visible:ring-ring/40 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <ArrowUp className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>
      <div className="flex min-h-4 items-center justify-between gap-2 px-1 text-[0.6875rem] text-muted-foreground">
        <span className="hidden sm:inline">
          <kbd className="font-sans">Enter</kbd> envía ·{' '}
          <kbd className="font-sans">Shift + Enter</kbd> salto de línea
        </span>
        <span className="sm:hidden">Las respuestas usan datos reales de tu inmobiliaria</span>
        {showCounter && (
          <span
            id={counterId}
            className={cn(
              'ml-auto tabular-nums',
              value.length >= CHAT_MAX_LEN - 50 && 'font-medium text-destructive',
            )}
          >
            {value.length.toLocaleString('es-CO')}/{CHAT_MAX_LEN.toLocaleString('es-CO')}
          </span>
        )}
      </div>
    </form>
  )
}
