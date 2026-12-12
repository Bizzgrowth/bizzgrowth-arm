import { useRouterState } from '@tanstack/react-router'
import { m, useDragControls, type Variants } from 'motion/react'
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { useSession } from '@/features/auth/session'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import { ChatHeader } from './components/chat-header'
import { DataChat } from './components/data-chat'
import {
  ASSISTANT_WINDOW_ID,
  closeAssistant,
  getAssistantState,
  setAssistantSize,
  useAssistantState,
} from './store'
import { suggestionsFor } from './suggestions'
import { useDataChat } from './use-data-chat'
import { useIsCompact, useVisualViewport } from './use-viewport'

/* Escritorio/tableta: nace de la burbuja (abajo a la derecha). Móvil: sube desde abajo. */
const desktopVariants: Variants = {
  open: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: 0.22, ease: ease.outExpo },
  },
  closed: {
    opacity: 0,
    scale: 0.9,
    y: 16,
    transition: { duration: 0.14, ease: ease.out },
  },
}
const compactVariants: Variants = {
  open: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.25, ease: ease.outExpo },
  },
  closed: {
    opacity: 0,
    y: 48,
    transition: { duration: 0.16, ease: ease.out },
  },
}

/** Por debajo de esto (px o px/s) soltar el asa no cierra: la hoja vuelve a su sitio. */
const DRAG_CLOSE_OFFSET = 110
const DRAG_CLOSE_VELOCITY = 600

/**
 * Ventana del asistente IA (chunk diferido, montada una vez en el layout tras la primera
 * apertura). NO modal en escritorio: la página sigue usable, Escape cierra y el foco vuelve a
 * la burbuja. En móvil ocupa la pantalla visible (descuenta el teclado) y bloquea el fondo.
 * Cerrada sigue montada (oculta e inerte): la conversación y el texto a medio escribir se
 * conservan al cerrar o navegar.
 */
export default function AssistantWindow() {
  const open = useAssistantState((s) => s.open)
  const size = useAssistantState((s) => s.size)
  const compact = useIsCompact()
  const viewport = useVisualViewport(open && compact)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const firstName = useSession()?.user.name.split(' ')[0]
  const chat = useDataChat(true)
  const [confirmReset, setConfirmReset] = useState(false)
  // Oculta (visibility) solo cuando terminó la animación de salida; abrir la muestra al instante.
  const [hidden, setHidden] = useState(!open)
  if (open && hidden) setHidden(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const titleId = useId()
  const dragControls = useDragControls()
  const { items: suggestions, context } = suggestionsFor(pathname)

  // Al abrir: foco en la pregunta (escritorio) o en la ventana (móvil: no saca el teclado).
  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => {
      if (compact) panelRef.current?.focus({ preventScroll: true })
      else inputRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [open, compact])

  // Móvil a pantalla completa: el panel de fondo queda inerte y sin scroll.
  useEffect(() => {
    if (!open || !compact) return
    const shell = document.querySelector<HTMLElement>('[data-app-shell]')
    const scroller = document.getElementById('app-scroll')
    shell?.setAttribute('inert', '')
    const prevOverflow = scroller?.style.overflow ?? ''
    if (scroller) scroller.style.overflow = 'hidden'
    return () => {
      shell?.removeAttribute('inert')
      if (scroller) scroller.style.overflow = prevOverflow
    }
  }, [open, compact])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Los eventos de React suben por portales (p. ej. el diálogo de confirmación): solo se
    // atiende Escape si nació dentro de la ventana.
    if (e.key !== 'Escape' || e.defaultPrevented) return
    if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return
    e.preventDefault()
    closeAssistant()
  }

  const onDragStart = (e: PointerEvent) => {
    if (e.target instanceof Element && e.target.closest('button')) return
    dragControls.start(e)
  }

  const expanded = size === 'expanded'

  return (
    <>
      <m.div
        ref={panelRef}
        id={ASSISTANT_WINDOW_ID}
        role="dialog"
        aria-labelledby={titleId}
        aria-modal={open && compact ? true : undefined}
        tabIndex={-1}
        inert={!open}
        onKeyDown={onKeyDown}
        variants={compact ? compactVariants : desktopVariants}
        initial="closed"
        animate={open ? 'open' : 'closed'}
        drag={compact ? 'y' : false}
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.6 }}
        onAnimationComplete={(name) => {
          if (name === 'closed' && !getAssistantState().open) setHidden(true)
        }}
        onDragEnd={(_, info) => {
          if (info.offset.y > DRAG_CLOSE_OFFSET || info.velocity.y > DRAG_CLOSE_VELOCITY) {
            closeAssistant()
          }
        }}
        style={compact && viewport ? { height: viewport.height, top: viewport.top } : undefined}
        className={cn(
          'fixed z-40 flex flex-col overflow-hidden bg-card text-card-foreground outline-none',
          !open && 'pointer-events-none',
          compact
            ? 'inset-x-0 top-0 h-dvh'
            : [
                'assistant-lift right-6 bottom-[9.75rem] origin-bottom-right rounded-3xl border shadow-2xl',
                expanded
                  ? 'h-[min(85dvh,calc(100dvh-11.25rem-var(--assistant-lift,0px)))] w-[min(40rem,calc(100vw-3rem))]'
                  : 'h-[min(44rem,calc(100dvh-11.25rem-var(--assistant-lift,0px)))] w-[min(26.5rem,calc(100vw-3rem))]',
              ],
        )}
      >
        <ChatHeader
          titleId={titleId}
          compact={compact}
          size={size}
          availability={chat.availability}
          canReset={chat.messages.length > 0 && !chat.clearing}
          onReset={() => setConfirmReset(true)}
          onToggleSize={() => setAssistantSize(expanded ? 'normal' : 'expanded')}
          onClose={closeAssistant}
          onDragStart={onDragStart}
        />
        <DataChat
          chat={chat}
          open={open}
          name={firstName}
          suggestions={suggestions}
          context={context}
          inputRef={inputRef}
        />
      </m.div>

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="¿Empezar una conversación nueva?"
        description="Se borran tus preguntas y respuestas anteriores. El resto del equipo no se ve afectado."
        confirmLabel="Borrar y empezar"
        destructive
        loading={chat.clearing}
        onConfirm={() =>
          chat.reset(() => {
            setConfirmReset(false)
            inputRef.current?.focus({ preventScroll: true })
          })
        }
      />
    </>
  )
}
