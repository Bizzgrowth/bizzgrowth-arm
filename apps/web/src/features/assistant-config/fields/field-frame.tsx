import { AnimatePresence, m } from 'motion/react'
import { type ReactNode, useId } from 'react'
import { cn } from '@/lib/utils'
import type { NodeField } from '../schema-fields'

/** Props comunes de los controles del formulario de un nodo. */
export interface FieldProps<T> {
  field: NodeField
  value: T
  // Método (no propiedad): permite tratar los controles de forma genérica (`FieldProps<unknown>`).
  onChange(value: T): void
  help?: string
  /** Error del campo (o de la lista completa). */
  error?: string
  /** Error de un elemento o subcampo: `errorAt('0.text')`. */
  errorAt?: (path: string) => string | undefined
  disabled?: boolean
  /** Opciones que no se pueden desmarcar (motivos fijos, nombre completo). */
  locked?: readonly string[]
}

/**
 * Marco de un campo: etiqueta, dato a la derecha (límites, contador), control, ayuda y error con
 * animación de altura. `as="fieldset"` para grupos de opciones (la etiqueta es la `legend`).
 */
export function FieldFrame({
  field,
  help,
  error,
  aside,
  controlId,
  as = 'div',
  children,
}: {
  field: Pick<NodeField, 'label'>
  help?: string
  error?: string
  aside?: ReactNode
  controlId?: string
  as?: 'div' | 'fieldset'
  children: ReactNode
}) {
  const id = useId()
  const helpId = help ? `${id}-help` : undefined
  const errorId = error ? `${id}-error` : undefined
  const Tag = as
  const headClass = 'flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-1'
  // La `legend` debe ser el primer hijo del fieldset: el dato de la derecha va dentro.
  const head =
    as === 'fieldset' ? (
      <legend className={cn(headClass, 'mb-2 p-0')}>
        <span className="font-medium text-sm">{field.label}</span>
        {aside}
      </legend>
    ) : (
      <span className={headClass}>
        <label htmlFor={controlId} className="font-medium text-sm">
          {field.label}
        </label>
        {aside}
      </span>
    )
  return (
    <Tag
      className={cn('grid min-w-0 gap-2', as === 'fieldset' && 'border-0 p-0')}
      aria-describedby={[helpId, errorId].filter(Boolean).join(' ') || undefined}
    >
      {head}
      {help && (
        <p id={helpId} className="-mt-1 text-muted-foreground text-xs leading-relaxed">
          {help}
        </p>
      )}
      {children}
      <AnimatePresence initial={false}>
        {error && (
          <m.p
            key="error"
            id={errorId}
            role="alert"
            className="overflow-hidden font-medium text-destructive text-xs"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            {error}
          </m.p>
        )}
      </AnimatePresence>
    </Tag>
  )
}
