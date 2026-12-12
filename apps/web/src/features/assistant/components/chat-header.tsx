import { Maximize2, Minimize2, SquarePen, X } from 'lucide-react'
import type { PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { AssistantSize } from '../store'
import type { Availability } from '../use-data-chat'
import { AssistantAvatar } from './chat-message'

/**
 * Cabecera de la ventana: identidad del asistente, estado de la IA y acciones (conversación
 * nueva, ampliar/reducir en escritorio, cerrar). En móvil trae un asa para arrastrar y cerrar.
 */
export function ChatHeader({
  titleId,
  compact,
  size,
  availability,
  canReset,
  onReset,
  onToggleSize,
  onClose,
  onDragStart,
}: {
  titleId: string
  compact: boolean
  size: AssistantSize
  availability: Availability
  canReset: boolean
  onReset: () => void
  onToggleSize: () => void
  onClose: () => void
  onDragStart?: (e: PointerEvent) => void
}) {
  const ok = availability === 'ok'
  return (
    <header
      onPointerDown={compact ? onDragStart : undefined}
      className={cn(
        'relative flex shrink-0 items-center gap-3 border-b bg-card px-4 pb-3',
        compact ? 'touch-none pt-[max(1rem,env(safe-area-inset-top))]' : 'pt-3',
      )}
    >
      {compact && (
        <span
          className="absolute top-[max(0.375rem,calc(env(safe-area-inset-top)-0.5rem))] left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-muted-foreground/25"
          aria-hidden="true"
        />
      )}
      <span className="relative">
        <AssistantAvatar className="size-9 bg-primary text-primary-foreground ring-0 [&_svg]:size-4" />
        <span
          className={cn(
            'absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-card',
            ok ? 'bg-success' : 'bg-warning',
          )}
          aria-hidden="true"
        />
      </span>
      <div className="grid min-w-0 flex-1">
        <h2 id={titleId} className="truncate font-display font-semibold text-base leading-tight">
          Asistente IA
        </h2>
        <p className="truncate text-muted-foreground text-xs">
          {ok ? 'Pregunta en lenguaje natural' : 'IA sin conexión por ahora'}
        </p>
      </div>
      <div className="-mr-1.5 flex shrink-0 items-center gap-0.5">
        <SimpleTooltip label="Conversación nueva" side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onReset}
            disabled={!canReset}
            aria-label="Conversación nueva (borra el historial)"
          >
            <SquarePen />
          </Button>
        </SimpleTooltip>
        {!compact && (
          <SimpleTooltip label={size === 'expanded' ? 'Reducir' : 'Ampliar'} side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onToggleSize}
              aria-label={size === 'expanded' ? 'Reducir la ventana' : 'Ampliar la ventana'}
              aria-pressed={size === 'expanded'}
            >
              {size === 'expanded' ? <Minimize2 /> : <Maximize2 />}
            </Button>
          </SimpleTooltip>
        )}
        <SimpleTooltip label="Cerrar · Esc" side="bottom">
          <Button
            variant="ghost"
            size={compact ? 'icon' : 'icon-sm'}
            onClick={onClose}
            aria-label="Cerrar el asistente"
          >
            <X />
          </Button>
        </SimpleTooltip>
      </div>
    </header>
  )
}
