import {
  AI_ALERT_PLATFORM_TOPICS,
  AI_ALERT_TENANT_TOPICS,
  AI_ALERT_TOPIC_HINTS,
  AI_ALERT_TOPIC_LABELS,
  type AiAlertTargetKind,
  type AiAlertTopic,
} from '@inmobiliaria/contracts'
import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'

/**
 * Temas que se ofrecen según el dueño y el tipo de destino. El «Copiloto del equipo» se marca
 * solo en GRUPOS (DÓNDE); por chat directo lo usa cada persona autorizada sin registrar su celular
 * aquí (QUIÉN se gestiona en «Copiloto del equipo»).
 */
export function offeredTopics(
  scope: 'platform' | 'tenant',
  kind: AiAlertTargetKind,
): readonly AiAlertTopic[] {
  if (scope === 'platform') return AI_ALERT_PLATFORM_TOPICS
  return kind === 'group'
    ? AI_ALERT_TENANT_TOPICS
    : AI_ALERT_TENANT_TOPICS.filter((t) => t !== 'copilot')
}

/**
 * Qué avisos recibe un destino de la inmobiliaria: citas, atención del equipo y fallas de
 * la IA. Los destinos de la plataforma eligen entre fallas de la IA y avisos del servidor
 * (`topics`). Siempre queda al menos uno (el último marcado no se puede quitar).
 */
export function TopicPicker({
  value,
  onChange,
  topics = AI_ALERT_TENANT_TOPICS,
  disabled,
  className,
}: {
  value: readonly AiAlertTopic[]
  onChange: (next: AiAlertTopic[]) => void
  /** Qué temas se ofrecen (por defecto, los de una inmobiliaria). */
  topics?: readonly AiAlertTopic[]
  disabled?: boolean
  className?: string
}) {
  const base = useId()
  const toggle = (t: AiAlertTopic, on: boolean) =>
    onChange(topics.filter((x) => (x === t ? on : value.includes(x))))
  return (
    <fieldset className={cn('grid gap-2', className)}>
      <legend className="mb-1.5 font-medium text-muted-foreground text-xs">
        Qué avisos recibe
      </legend>
      <div className={cn('grid gap-2', topics.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        {topics.map((t) => {
          const id = `${base}-${t}`
          const checked = value.includes(t)
          const last = checked && value.length === 1
          return (
            <label
              key={t}
              htmlFor={id}
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 transition-colors',
                checked ? 'border-primary/40 bg-primary/5' : 'hover:bg-accent/60',
                (disabled || last) && 'cursor-default',
              )}
              title={last ? 'Deja al menos un tipo de aviso' : undefined}
            >
              <Checkbox
                id={id}
                checked={checked}
                disabled={disabled || last}
                onCheckedChange={(v) => toggle(t, v === true)}
                className="mt-0.5"
              />
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium text-sm leading-tight">
                  {AI_ALERT_TOPIC_LABELS[t]}
                </span>
                <span className="text-muted-foreground text-xs leading-snug">
                  {AI_ALERT_TOPIC_HINTS[t]}
                </span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
