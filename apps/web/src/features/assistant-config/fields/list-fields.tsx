import { QUALIFICATION_FIELDS, type QualificationField } from '@inmobiliaria/contracts'
import { Check, Lock, Plus, Trash2 } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { LIST_ITEM_COPY, optionLabel } from '../copy'
import type { FieldSpec } from '../schema-fields'
import { FieldFrame, type FieldProps } from './field-frame'

/*
 * Controles de listas: opciones múltiples (con las fijas bloqueadas), textos cortos, objetos
 * (frase + bloqueo, cliente + asistente) y las preguntas de Calificación (cada una opcional u
 * obligatoria). Los topes de elementos y caracteres salen del esquema.
 */

const counter = (n: number, max: number) => (
  <span className="text-muted-foreground text-xs tabular-nums">
    {n} / {max}
  </span>
)

const enter = {
  initial: { opacity: 0, y: -6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, transition: { duration: 0.12 } },
  transition: { duration: 0.22 },
}

/** Opciones múltiples como fichas marcables; las fijas se ven marcadas y con candado. */
export function EnumListField({
  field,
  value,
  onChange,
  help,
  error,
  disabled,
  locked = [],
}: FieldProps<string[]>) {
  const spec = field.spec as Extract<FieldSpec, { kind: 'enum-list' }>
  const list = value ?? []
  const toggle = (opt: string) =>
    onChange(
      list.includes(opt)
        ? list.filter((v) => v !== opt)
        : spec.options.filter((o) => o === opt || list.includes(o)),
    )
  return (
    <FieldFrame field={field} help={help} error={error} as="fieldset">
      <div className="flex flex-wrap gap-2">
        {spec.options.map((opt) => {
          const fixed = locked.includes(opt)
          const on = fixed || list.includes(opt)
          return (
            // biome-ignore lint/a11y/useSemanticElements: ficha marcable con estilo propio (y candado en las fijas)
            <button
              key={opt}
              type="button"
              role="checkbox"
              aria-checked={on}
              aria-disabled={fixed || disabled || undefined}
              title={fixed ? 'Siempre activo: no se puede quitar' : undefined}
              onClick={() => !fixed && !disabled && toggle(opt)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium text-xs outline-none transition-colors duration-200',
                'focus-visible:ring-[3px] focus-visible:ring-ring/30',
                on
                  ? 'border-primary/50 bg-primary/10 text-foreground dark:bg-primary/18'
                  : 'bg-card text-muted-foreground hover:border-ring/40 hover:text-foreground',
                fixed && 'cursor-default',
              )}
            >
              {fixed ? (
                <Lock className="size-3" aria-hidden="true" />
              ) : on ? (
                <Check className="size-3.5 text-primary" aria-hidden="true" />
              ) : (
                <Plus className="size-3.5" aria-hidden="true" />
              )}
              {optionLabel(field.name, opt)}
            </button>
          )
        })}
      </div>
    </FieldFrame>
  )
}

/** Lista de textos cortos (preguntas propias, temas fuera de alcance). */
export function TextListField({
  field,
  value,
  onChange,
  help,
  error,
  errorAt,
  disabled,
}: FieldProps<string[]>) {
  const spec = field.spec as Extract<FieldSpec, { kind: 'text-list' }>
  const list = value ?? []
  const copy = LIST_ITEM_COPY[field.name]
  const id = useId()
  return (
    <FieldFrame
      field={field}
      help={help}
      error={error}
      as="fieldset"
      aside={counter(list.length, spec.max)}
    >
      <ul className="grid gap-2">
        <AnimatePresence initial={false}>
          {list.map((item, i) => {
            const itemError = errorAt?.(String(i))
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: elementos sin id propio; se editan en su lugar
              <m.li key={i} {...enter} className="grid gap-1">
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-${i}`}
                    value={item}
                    maxLength={spec.itemMax + 20}
                    disabled={disabled}
                    aria-label={`${field.label} ${i + 1}`}
                    aria-invalid={itemError ? true : undefined}
                    placeholder={copy?.placeholders?.item}
                    onChange={(e) => onChange(list.map((v, j) => (j === i ? e.target.value : v)))}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Quitar ${field.label.toLowerCase()} ${i + 1}`}
                    disabled={disabled}
                    onClick={() => onChange(list.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                </div>
                {itemError && <p className="font-medium text-destructive text-xs">{itemError}</p>}
              </m.li>
            )
          })}
        </AnimatePresence>
      </ul>
      {list.length === 0 && copy && <p className="text-muted-foreground text-xs">{copy.empty}</p>}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        disabled={disabled || list.length >= spec.max}
        onClick={() => onChange([...list, ''])}
      >
        <Plus />
        {copy?.add ?? 'Agregar'}
      </Button>
    </FieldFrame>
  )
}

type Item = Record<string, unknown>

/** Lista de objetos con subcampos de texto y sí/no (frases prohibidas, ejemplos de tono). */
export function ObjectListField({
  field,
  value,
  onChange,
  help,
  error,
  errorAt,
  disabled,
}: FieldProps<Item[]>) {
  const spec = field.spec as Extract<FieldSpec, { kind: 'object-list' }>
  const list = value ?? []
  const copy = LIST_ITEM_COPY[field.name]
  const id = useId()
  const blank = (): Item =>
    Object.fromEntries(
      Object.entries(spec.item).map(([k, s]) => [k, s.kind === 'boolean' ? false : '']),
    )
  const set = (i: number, key: string, v: unknown) =>
    onChange(list.map((item, j) => (j === i ? { ...item, [key]: v } : item)))
  return (
    <FieldFrame
      field={field}
      help={help}
      error={error}
      as="fieldset"
      aside={counter(list.length, spec.max)}
    >
      <ul className="grid gap-2.5">
        <AnimatePresence initial={false}>
          {list.map((item, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: elementos sin id propio; se editan en su lugar
            <m.li key={i} {...enter} className="grid gap-3 rounded-xl border bg-muted/25 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-muted-foreground text-xs">
                  {field.name === 'examples' ? `Ejemplo ${i + 1}` : `${i + 1}.`}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="-my-1 size-8"
                  aria-label={`Quitar ${field.label.toLowerCase()} ${i + 1}`}
                  disabled={disabled}
                  onClick={() => onChange(list.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
              {Object.entries(spec.item).map(([key, sub]) => {
                const label = copy?.fields[key] ?? key
                const subError = errorAt?.(`${i}.${key}`)
                const inputId = `${id}-${i}-${key}`
                if (sub.kind === 'boolean') {
                  return (
                    <label
                      key={key}
                      htmlFor={inputId}
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      {label}
                      <Switch
                        id={inputId}
                        checked={Boolean(item[key])}
                        disabled={disabled}
                        onCheckedChange={(v) => set(i, key, v)}
                      />
                    </label>
                  )
                }
                const max = sub.kind === 'text' ? sub.max : 300
                const text = String(item[key] ?? '')
                const common = {
                  id: inputId,
                  value: text,
                  disabled,
                  placeholder: copy?.placeholders?.[key],
                  'aria-invalid': subError ? true : undefined,
                }
                return (
                  <div key={key} className="grid gap-1">
                    <label htmlFor={inputId} className="flex justify-between gap-2 text-xs">
                      <span className="font-medium">{label}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {text.length} / {max}
                      </span>
                    </label>
                    {max > 120 ? (
                      <Textarea
                        {...common}
                        rows={2}
                        onChange={(e) => set(i, key, e.target.value)}
                      />
                    ) : (
                      <Input {...common} onChange={(e) => set(i, key, e.target.value)} />
                    )}
                    {subError && <p className="font-medium text-destructive text-xs">{subError}</p>}
                  </div>
                )
              })}
            </m.li>
          ))}
        </AnimatePresence>
      </ul>
      {list.length === 0 && copy && <p className="text-muted-foreground text-xs">{copy.empty}</p>}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        disabled={disabled || list.length >= spec.max}
        onClick={() => onChange([...list, blank()])}
      >
        <Plus />
        {copy?.add ?? 'Agregar'}
      </Button>
    </FieldFrame>
  )
}

type Question = { field: QualificationField; required: boolean }

/** Preguntas de Calificación: marcar las que hace y cuáles son obligatorias antes de buscar. */
export function QuestionsField({
  field,
  value,
  onChange,
  help,
  error,
  disabled,
}: FieldProps<Question[]>) {
  const spec = field.spec as Extract<FieldSpec, { kind: 'object-list' }>
  const list = value ?? []
  const byField = new Map(list.map((q) => [q.field, q]))
  const full = list.length >= spec.max
  const toggle = (f: QualificationField) =>
    onChange(
      byField.has(f)
        ? list.filter((q) => q.field !== f)
        : QUALIFICATION_FIELDS.flatMap((o) =>
            o === f
              ? [{ field: f, required: false }]
              : byField.has(o)
                ? [byField.get(o) as Question]
                : [],
          ),
    )
  const setRequired = (f: QualificationField, required: boolean) =>
    onChange(list.map((q) => (q.field === f ? { ...q, required } : q)))
  return (
    <FieldFrame
      field={field}
      help={help}
      error={error}
      as="fieldset"
      aside={counter(list.length, spec.max)}
    >
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {QUALIFICATION_FIELDS.map((f) => {
          const q = byField.get(f)
          const label = optionLabel('field', f)
          return (
            <li
              key={f}
              className={cn(
                'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors duration-200',
                q ? 'border-primary/40 bg-primary/5 dark:bg-primary/10' : 'bg-card',
              )}
            >
              <label className="flex min-w-0 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 ac-accent"
                  checked={Boolean(q)}
                  disabled={disabled || (!q && full)}
                  onChange={() => toggle(f)}
                />
                <span className="truncate">{label}</span>
              </label>
              {q && (
                <button
                  type="button"
                  aria-pressed={q.required}
                  aria-label={`${label}: ${q.required ? 'obligatoria' : 'opcional'}`}
                  disabled={disabled}
                  onClick={() => setRequired(f, !q.required)}
                  className={cn(
                    'shrink-0 rounded-full px-2 py-0.5 font-medium text-[0.7rem] outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/30',
                    q.required
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:text-foreground',
                  )}
                >
                  {q.required ? 'Obligatoria' : 'Opcional'}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </FieldFrame>
  )
}
