import { Sparkles, X } from 'lucide-react'
import { lazy, Suspense, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { isEditableTarget, MOD_KEY } from '@/features/shell/shortcuts'
import { cn } from '@/lib/utils'
import { watchScrollDirection } from './scroll-hide'
import {
  ASSISTANT_LAUNCHER_ID,
  ASSISTANT_WINDOW_ID,
  toggleAssistant,
  useAssistantState,
} from './store'
import './assistant.css'

const loadWindow = () => import('./assistant-window')
// El chat (mensajes, Zod de contracts, motion de la ventana) llega en su propio chunk la
// primera vez que se abre; la burbuja solo trae este archivo y el estado.
const AssistantWindow = lazy(loadWindow)

/**
 * Burbuja del asistente IA (abajo a la derecha, en todo el panel autenticado) y la ventana del
 * chat, diferida. Portal a <body>: la transición de página aplica `transform` y un `fixed`
 * dentro quedaría anclado a ella. Sube sobre las barras de acción fijas (`--assistant-lift`).
 */
export function AssistantLauncher() {
  const open = useAssistantState((s) => s.open)
  const size = useAssistantState((s) => s.size)
  const unread = useAssistantState((s) => s.unread)
  const loaded = useAssistantState((s) => s.loaded)

  useEffect(() => {
    const root = document.documentElement
    root.dataset.assistant = open ? size : 'closed'
  }, [open, size])
  useEffect(() => () => void delete document.documentElement.dataset.assistant, [])

  // Escribiendo en un campo de la página (p. ej. el compositor de la conversación del lead):
  // en móvil la burbuja se aparta (CSS) para no tapar el campo ni su botón de enviar.
  useEffect(() => {
    const root = document.documentElement
    const onFocusIn = (e: FocusEvent) => {
      const inChat =
        e.target instanceof Node && document.getElementById(ASSISTANT_WINDOW_ID)?.contains(e.target)
      if (isEditableTarget(e.target) && !inChat) root.dataset.assistantTyping = ''
      else delete root.dataset.assistantTyping
    }
    const onFocusOut = () => delete root.dataset.assistantTyping
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
      delete root.dataset.assistantTyping
    }
  }, [])

  useEffect(() => watchScrollDirection(), [])

  const label = open ? 'Cerrar el asistente IA' : 'Abrir el asistente IA'

  return createPortal(
    <>
      {loaded && (
        <Suspense fallback={null}>
          <AssistantWindow />
        </Suspense>
      )}
      <SimpleTooltip label={`${open ? 'Cerrar' : 'Asistente IA'} · ${MOD_KEY} J`} side="left">
        <button
          id={ASSISTANT_LAUNCHER_ID}
          type="button"
          onClick={toggleAssistant}
          onPointerEnter={() => void loadWindow()}
          onFocus={() => void loadWindow()}
          aria-label={unread && !open ? `${label} (respuesta nueva)` : label}
          aria-expanded={open}
          aria-controls={loaded ? ASSISTANT_WINDOW_ID : undefined}
          aria-haspopup="dialog"
          data-open={open || undefined}
          className={cn(
            'assistant-fab assistant-lift fixed z-40 grid size-13 place-items-center rounded-full outline-none sm:size-14',
            // Más arriba que la esquina: no tapa el botón de enviar de la Bandeja ni otros controles
            // que viven abajo a la derecha.
            'right-[max(1rem,env(safe-area-inset-right))] bottom-[max(5rem,env(safe-area-inset-bottom))] sm:right-6 sm:bottom-22',
            'bg-primary text-primary-foreground shadow-lg ring-1 ring-primary/20 hover:shadow-xl active:scale-95',
            'focus-visible:ring-[4px] focus-visible:ring-ring/40',
            // En móvil la ventana ocupa la pantalla y trae su propio botón de cerrar.
            open && 'max-sm:invisible',
          )}
        >
          <Sparkles
            className={cn(
              'col-start-1 row-start-1 size-6 transition-[opacity,rotate,scale] duration-200 motion-reduce:transition-none',
              open ? 'rotate-90 scale-50 opacity-0' : 'opacity-100',
            )}
            aria-hidden="true"
          />
          <X
            className={cn(
              'col-start-1 row-start-1 size-6 transition-[opacity,rotate,scale] duration-200 motion-reduce:transition-none',
              open ? 'opacity-100' : '-rotate-90 scale-50 opacity-0',
            )}
            aria-hidden="true"
          />
          {unread && !open && (
            <span
              className="absolute top-0.5 right-0.5 size-3.5 rounded-full bg-destructive ring-2 ring-background"
              aria-hidden="true"
            >
              <span className="absolute inset-0 animate-ping rounded-full bg-destructive/60 motion-reduce:animate-none" />
            </span>
          )}
        </button>
      </SimpleTooltip>
    </>,
    document.body,
  )
}
