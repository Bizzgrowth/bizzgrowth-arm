import { Minus, Plus } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { CREATIVITY_STEPS, FIELD_UNITS, OPTION_LABELS, optionLabel } from '../copy'
import type { FieldSpec } from '../schema-fields'
import { FieldFrame, type FieldProps } from './field-frame'

/*
 * Controles simples del formulario de un nodo: interruptor, opciones, número con pasos y texto.
 * Todos reciben la ayuda y los límites del esquema (`FieldFrame`) y avisan el error del campo.
 */

export function BooleanField({ field, value, onChange, help, disabled }: FieldProps<boolean>) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border bg-card p-3.5">
      <div className="grid gap-0.5">
        <label htmlFor={id} className="font-medium text-sm">
          {field.label}
        </label>
        {help && <p className="text-muted-foreground text-xs">{help}</p>}
      </div>
      <Switch
        id={id}
        checked={Boolean(value)}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v)}
      />
    </div>
  )
}

/** Opciones como tarjetas de radio (todas las listas cerradas de los nodos tienen 2 o 3). */
export function EnumField({ field, value, onChange, help, error, disabled }: FieldProps<string>) {
  const spec = field.spec as Extract<FieldSpec, { kind: 'enum' }>
  const name = useId()
  return (
    <FieldFrame field={field} help={help} error={error} as="fieldset">
      <div
        className={cn(
          'grid gap-2',
          spec.options.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3',
        )}
      >
        {spec.options.map((opt) => {
          const hint = OPTION_LABELS[field.name]?.[opt]?.hint
          const checked = value === opt
          return (
            <label
              key={opt}
              className={cn(
                'relative flex cursor-pointer items-start gap-2.5 rounded-xl border bg-card p-3 text-sm transition-[border-color,background-color] duration-200',
                'hover:border-ring/40 ac-focus-within',
                checked && 'border-primary/60 bg-primary/5 shadow-xs dark:bg-primary/10',
                disabled && 'cursor-not-allowed opacity-60',
              )}
            >
              <input
                type="radio"
                name={name}
                value={opt}
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(opt)}
                className="mt-0.5 size-4 shrink-0 ac-accent"
              />
              <span className="grid gap-0.5">
                <span className="font-medium leading-tight">{optionLabel(field.name, opt)}</span>
                {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
              </span>
            </label>
          )
        })}
      </div>
    </FieldFrame>
  )
}

/** Número entero con − / + y el rango del esquema (la creatividad va como escala de 5 pasos). */
export function IntField({ field, value, onChange, help, error, disabled }: FieldProps<number>) {
  const spec = field.spec as Extract<FieldSpec, { kind: 'int' }>
  const id = useId()
  const n = typeof value === 'number' ? value : spec.min
  if (field.name === 'creativity') {
    return (
      <FieldFrame field={field} help={help} error={error} as="fieldset">
        <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label={field.label}>
          {CREATIVITY_STEPS.map((label, i) => {
            const step = i + 1
            const active = step === n
            return (
              // biome-ignore lint/a11y/useSemanticElements: escala de 5 pasos con estilo propio
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                onClick={() => onChange(step)}
                className={cn(
                  'grid gap-1 rounded-xl border bg-card px-1.5 py-2 text-center outline-none transition-[border-color,background-color] duration-200',
                  'hover:border-ring/40 focus-visible:ring-[3px] focus-visible:ring-ring/30',
                  active && 'border-primary/60 bg-primary/8 dark:bg-primary/15',
                )}
              >
                <span className="flex justify-center gap-0.5" aria-hidden="true">
                  {CREATIVITY_STEPS.map((s, j) => (
                    <span
                      key={s}
                      className={cn(
                        'h-3 w-1 rounded-full',
                        j <= i ? 'bg-primary' : 'bg-muted-foreground/20',
                      )}
                    />
                  ))}
                </span>
                <span className="text-[0.7rem] leading-tight">{label}</span>
              </button>
            )
          })}
        </div>
      </FieldFrame>
    )
  }
  const unit = FIELD_UNITS[field.name]
  const set = (v: number) => onChange(Math.min(spec.max, Math.max(spec.min, Math.round(v))))
  const range = spec.max - spec.min
  const step = range > 1000 ? 100 : range > 200 ? 50 : 1
  return (
    <FieldFrame
      field={field}
      help={help}
      error={error}
      controlId={id}
      aside={
        <span className="text-muted-foreground text-xs tabular-nums">
          {spec.min}–{spec.max}
          {unit ? ` ${unit}` : ''} · por defecto {String(field.defaultValue)}
        </span>
      }
    >
      <div className="flex w-full max-w-60 items-center gap-1.5">
        <button
          type="button"
          aria-label={`Bajar ${field.label}`}
          disabled={disabled || n <= spec.min}
          onClick={() => set(n - step)}
          className="grid size-10 shrink-0 place-items-center rounded-lg border bg-card transition-colors hover:bg-accent disabled:opacity-40"
        >
          <Minus className="size-4" aria-hidden="true" />
        </button>
        <div className="relative min-w-0 flex-1">
          <NumberBox
            id={id}
            value={n}
            min={spec.min}
            max={spec.max}
            step={step}
            disabled={disabled}
            invalid={Boolean(error)}
            onValue={onChange}
            className={cn('text-center tabular-nums', unit && 'pr-16')}
          />
          {unit && (
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground text-xs">
              {unit}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={`Subir ${field.label}`}
          disabled={disabled || n >= spec.max}
          onClick={() => set(n + step)}
          className="grid size-10 shrink-0 place-items-center rounded-lg border bg-card transition-colors hover:bg-accent disabled:opacity-40"
        >
          <Plus className="size-4" aria-hidden="true" />
        </button>
      </div>
    </FieldFrame>
  )
}

/**
 * Caja numérica con texto propio: se puede borrar y escribir otro número sin que el valor salte
 * al mínimo; vacío no cambia el valor y al salir del campo vuelve a mostrarlo.
 */
function NumberBox({
  value,
  onValue,
  invalid,
  ...props
}: {
  id: string
  value: number
  min: number
  max: number
  step: number
  disabled?: boolean
  invalid: boolean
  className?: string
  onValue: (n: number) => void
}) {
  const [text, setText] = useState(String(value))
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando el valor cambia desde fuera (− / +, recargar)
  useEffect(() => {
    if (Number(text) !== value || text.trim() === '') setText(String(value))
  }, [value])
  return (
    <Input
      {...props}
      type="number"
      inputMode="numeric"
      value={text}
      aria-invalid={invalid || undefined}
      onChange={(e) => {
        setText(e.target.value)
        const v = e.target.valueAsNumber
        if (Number.isFinite(v)) onValue(v)
      }}
      onBlur={() => setText(String(value))}
    />
  )
}

/** Texto: una línea hasta 120 caracteres; párrafo con contador si es más largo. */
export function TextField({
  field,
  value,
  onChange,
  help,
  error,
  disabled,
}: FieldProps<string | null>) {
  const spec = field.spec as Extract<FieldSpec, { kind: 'text' }>
  const id = useId()
  const text = value ?? ''
  const long = spec.max > 120
  const ratio = text.length / spec.max
  const change = (v: string) => onChange(spec.nullable && v.trim() === '' ? null : v)
  return (
    <FieldFrame
      field={field}
      help={help}
      error={error}
      controlId={id}
      aside={
        <span
          aria-live="polite"
          className={cn(
            'text-xs tabular-nums',
            ratio > 1
              ? 'font-semibold text-destructive'
              : ratio > 0.9
                ? 'text-warning-foreground dark:text-warning'
                : 'text-muted-foreground',
          )}
        >
          {text.length.toLocaleString('es-CO')} / {spec.max.toLocaleString('es-CO')}
        </span>
      }
    >
      {long ? (
        <Textarea
          id={id}
          value={text}
          disabled={disabled}
          rows={field.name === 'extra_instructions' ? 10 : 4}
          aria-invalid={error ? true : undefined}
          onChange={(e) => change(e.target.value)}
          className="leading-relaxed"
        />
      ) : (
        <Input
          id={id}
          value={text}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(e) => change(e.target.value)}
        />
      )}
    </FieldFrame>
  )
}
