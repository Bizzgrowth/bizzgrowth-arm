import { Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { type AssistantActivity, activityVerb } from './steps'
import './activity.css'

/*
 * Indicador en vivo del Empleado IA, el MISMO en la Bandeja (hilo y fila de la lista) y en
 * el chat de prueba del módulo: «Empleado IA está pensando…», «… está buscando propiedades…»,
 * «… está escribiendo…». Es interno: nunca se le muestra al cliente.
 */

/** Los tres puntos animados (color del texto que los rodea). */
export function TypingDots() {
  return (
    <span className="typing-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  )
}

/** Texto en línea (fila de la lista): «Empleado IA está buscando propiedades…». */
export function AssistantActivityLabel({ activity }: { activity: AssistantActivity }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 font-medium text-primary">
      <span className="truncate">Empleado IA está {activityVerb(activity)}</span>
      <TypingDots />
    </span>
  )
}

/**
 * Burbuja bajo el último mensaje (hilo de la Bandeja y chat de prueba), del lado del Empleado IA.
 * `side`: a la derecha en la Bandeja (salientes) y a la izquierda en el chat de prueba.
 */
export function AssistantActivityBubble({
  activity,
  side = 'end',
  className,
}: {
  activity: AssistantActivity
  side?: 'start' | 'end'
  className?: string
}) {
  const verb = activityVerb(activity)
  return (
    <div className={cn('flex', side === 'end' ? 'justify-end' : 'justify-start', className)}>
      <p
        role="status"
        aria-live="polite"
        className={cn(
          'inline-flex max-w-full items-center gap-1.5 rounded-2xl border border-primary/15 bg-primary/6 px-3 py-1.5 text-primary text-xs dark:bg-primary/12',
          side === 'end' ? 'rounded-br-md' : 'rounded-bl-md',
        )}
      >
        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">
          <span className="font-semibold">Empleado IA</span>{' '}
          <span className={activity.state === 'thinking' ? 'ai-thinking-text' : undefined}>
            está {verb}
          </span>
        </span>
        <TypingDots />
      </p>
    </div>
  )
}
