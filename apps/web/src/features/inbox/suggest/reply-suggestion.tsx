import { CornerDownLeft, Loader2, RefreshCw, Sparkles, TriangleAlert, X } from 'lucide-react'
import { m, useReducedMotion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { SuggestionState } from './use-reply-suggestion'

/*
 * Tarjeta de la respuesta sugerida sobre el cuadro de texto de la Bandeja: preparando
 * (líneas con brillo), lista (texto, «confirma antes de enviar» y acciones) o error. «Usar» pone el
 * borrador en el cuadro (el asesor lo edita y lo envía él); «Otra» pide una nueva; ✕ la descarta.
 */

const LOADING_COPY = {
  button: 'Preparando una respuesta con el chat, la ficha y los inmuebles conversados…',
  take: 'Tomaste el chat: preparo una respuesta para el último mensaje del cliente…',
  open: 'Preparo una respuesta para el último mensaje del cliente…',
} as const

export function ReplySuggestionCard({
  state,
  stale,
  onUse,
  onAnother,
  onDismiss,
}: {
  state: SuggestionState
  stale: boolean
  onUse: (text: string) => void
  onAnother: () => void
  onDismiss: () => void
}) {
  const reduce = useReducedMotion()
  if (state.status === 'idle') return null
  return (
    <m.section
      aria-label="Respuesta sugerida por la IA"
      aria-live="polite"
      initial={reduce ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        'relative grid grid-cols-[minmax(0,1fr)] gap-2 overflow-hidden rounded-xl border px-3 py-2.5',
        'border-primary/25 bg-gradient-to-br from-primary/[0.07] via-card to-card',
        'dark:border-primary/30 dark:from-primary/[0.14]',
      )}
    >
      <header className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/12 text-primary">
          <Sparkles className="size-3.5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-sm">Respuesta sugerida</span>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[0.6875rem] text-muted-foreground max-sm:hidden">
          Borrador · no se envía sola
        </span>
        <SimpleTooltip label="Descartar">
          <Button
            variant="ghost"
            size="icon"
            className="size-7 shrink-0 rounded-full"
            onClick={onDismiss}
            aria-label="Descartar la sugerencia"
          >
            <X className="size-4" />
          </Button>
        </SimpleTooltip>
      </header>

      {state.status === 'loading' && (
        <div className="grid gap-2 py-0.5">
          <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
            <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
            {LOADING_COPY[state.trigger]}
          </p>
          <Skeleton className="h-3 w-[92%]" />
          <Skeleton className="h-3 w-[70%]" />
        </div>
      )}

      {state.status === 'error' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="flex min-w-0 flex-1 items-start gap-1.5 text-sm text-warning-foreground dark:text-warning">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{state.message}</span>
          </p>
          {!state.limit && (
            <Button variant="outline" size="sm" className="h-8 shrink-0" onClick={onAnother}>
              <RefreshCw className="size-3.5" aria-hidden="true" /> Reintentar
            </Button>
          )}
        </div>
      )}

      {state.status === 'ready' && (
        <>
          <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">
            {state.data.text}
          </p>
          {state.data.gaps.length > 0 && (
            <div className="grid gap-1 rounded-lg bg-warning/10 px-2.5 py-2 text-xs dark:bg-warning/12">
              <span className="font-medium text-warning-foreground dark:text-warning">
                Confirma antes de enviar (no está en los datos):
              </span>
              <ul className="grid gap-0.5">
                {state.data.gaps.map((g) => (
                  <li key={g} className="flex gap-1.5">
                    <span aria-hidden="true">•</span>
                    <span className="min-w-0 break-words">{g}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {stale && (
            <p className="text-muted-foreground text-xs">
              El cliente escribió algo nuevo: pide otra para responderle eso también.
            </p>
          )}
          <footer className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="h-8" onClick={() => onUse(state.data.text)}>
              <CornerDownLeft className="size-3.5" aria-hidden="true" /> Usar
            </Button>
            <Button variant="outline" size="sm" className="h-8" onClick={onAnother}>
              <RefreshCw className="size-3.5" aria-hidden="true" /> Otra
            </Button>
            <span className="ml-auto text-[0.6875rem] text-muted-foreground tabular-nums">
              {state.data.usage.used} de {state.data.usage.limit} hoy
            </span>
          </footer>
        </>
      )}
    </m.section>
  )
}

/** Botón «Sugerir respuesta» del compositor (solo icono; la etiqueta va en el tooltip). */
export function SuggestButton({
  busy,
  disabled,
  onClick,
}: {
  busy: boolean
  disabled: boolean
  onClick: () => void
}) {
  const label = disabled ? 'Sin mensajes del cliente para responder' : 'Sugerir respuesta con IA'
  return (
    <SimpleTooltip label={label}>
      <span>
        <Button
          variant="ghost"
          size="icon"
          className="size-10 shrink-0 rounded-xl text-primary hover:bg-primary/10 hover:text-primary"
          onClick={onClick}
          disabled={disabled || busy}
          aria-label="Sugerir respuesta"
        >
          {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
        </Button>
      </span>
    </SimpleTooltip>
  )
}
