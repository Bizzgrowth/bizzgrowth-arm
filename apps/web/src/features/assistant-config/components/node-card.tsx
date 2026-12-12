import {
  ASSISTANT_NODE_META,
  type AssistantConfig,
  type AssistantNodeId,
} from '@inmobiliaria/contracts'
import { ChevronRight, Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import { isNodeOn, nodeSummary } from '../node-summary'
import { GROUP_TONE, NODE_ICONS } from '../node-visuals'

/**
 * Tarjeta de un nodo (lienzo y lista móvil): icono, nombre, estado y un resumen generado de sus
 * parámetros. Es un botón: clic, Enter o Espacio abren su panel; el `aria-label` lleva el resumen.
 */
export function NodeCard({
  id,
  config,
  selected = false,
  changed = false,
  onSelect,
  variant = 'canvas',
}: {
  id: AssistantNodeId
  config: AssistantConfig
  selected?: boolean
  /** El borrador cambió este nodo respecto a la publicada. */
  changed?: boolean
  onSelect: (id: AssistantNodeId) => void
  variant?: 'canvas' | 'list'
}) {
  const meta = ASSISTANT_NODE_META[id]
  const Icon = NODE_ICONS[id]
  const tone = GROUP_TONE[meta.group]
  const on = isNodeOn(config, id)
  const summary = nodeSummary(config, id)
  const status = on ? 'Activo' : 'Apagado'
  return (
    <button
      type="button"
      data-node={id}
      data-state={on ? 'on' : 'off'}
      aria-label={`${meta.title}. ${status}${changed ? ', con cambios sin publicar' : ''}. ${summary}`}
      aria-pressed={selected}
      onClick={() => onSelect(id)}
      className={cn(
        'group/node relative grid w-full gap-2.5 overflow-hidden rounded-2xl border bg-card p-3.5 text-left shadow-xs outline-none',
        'transition-all duration-200 ease-(--ease-spring)',
        'hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-md motion-reduce:hover:translate-y-0',
        'focus-visible:ring-[3px] focus-visible:ring-ring/45',
        variant === 'canvas' && 'w-52',
        selected && cn('border-transparent', tone.ring),
        !on && 'bg-muted/40',
      )}
    >
      <span
        aria-hidden="true"
        className={cn('absolute inset-y-0 left-0 w-1', on ? tone.accent : 'bg-muted-foreground/30')}
      />
      <span className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-xl transition-colors',
            on ? tone.tile : 'bg-muted text-muted-foreground',
          )}
        >
          <Icon className="size-4.5" />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="line-clamp-2 font-semibold text-sm leading-tight">{meta.title}</span>
          <span className="flex items-center gap-1.5 text-[0.7rem] text-muted-foreground">
            <span
              aria-hidden="true"
              className={cn('size-1.5 rounded-full', on ? 'bg-success' : 'bg-muted-foreground/50')}
            />
            {status}
            {meta.required && (
              <span className="inline-flex items-center gap-0.5" title="Obligatorio: no se apaga">
                · <Lock className="size-3" aria-hidden="true" /> Fijo
              </span>
            )}
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover/node:translate-x-0.5"
        />
      </span>
      <span
        className={cn(
          'line-clamp-2 text-muted-foreground text-xs leading-snug',
          variant === 'canvas' && 'ac-two-lines',
          !on && 'opacity-70',
        )}
      >
        {on ? summary : 'El Empleado IA no usa este paso.'}
      </span>
      {changed && (
        <span className="flex w-fit items-center gap-1.5 rounded-full bg-warning/15 px-2 py-0.5 font-medium text-[0.7rem] text-warning-foreground dark:text-warning">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
          Sin publicar
        </span>
      )}
    </button>
  )
}
