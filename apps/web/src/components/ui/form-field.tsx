import { AnimatePresence, m } from 'motion/react'
import {
  type AriaAttributes,
  cloneElement,
  createContext,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useContext,
  useId,
} from 'react'
import { cn } from '@/lib/utils'
import { Label } from './label'

export interface ControlProps {
  id?: string
  'aria-invalid'?: AriaAttributes['aria-invalid']
  'aria-describedby'?: string
}

interface FieldControl {
  id: string
  /** Id de la etiqueta del campo (para `aria-labelledby` de controles que no son un control nativo). */
  labelId: string
  invalid: boolean
  describedBy: string | undefined
}

const FormFieldContext = createContext<FieldControl | null>(null)

/**
 * Para controles que no son el hijo directo del FormField (p. ej. `SelectTrigger` dentro de
 * `<Controller render={…}>` o de `<Select>`): id, `aria-invalid` y `aria-describedby` del
 * campo que los contiene, para que la etiqueta quede enlazada (5.5). Las props explícitas
 * del control tienen prioridad.
 */
export function useFormFieldControl(): FieldControl | null {
  return useContext(FormFieldContext)
}

/**
 * Enlace accesible de un control propio (selector, teléfono, hora…): sus props explícitas y, si
 * faltan, las del `FormField` que lo contiene. Así la etiqueta le da nombre aunque haya un
 * `<Controller render={…}>` o un envoltorio entre el campo y el control. Solo lo usan
 * los controles "de campo"; los controles internos (buscador de un popover…) no, para no
 * repetir el id.
 */
export function useFieldControlProps(props: ControlProps): ControlProps {
  const field = useFormFieldControl()
  return {
    id: props.id ?? field?.id,
    'aria-invalid': props['aria-invalid'] ?? (field?.invalid || undefined),
    'aria-describedby': props['aria-describedby'] ?? field?.describedBy,
  }
}

/**
 * Campo de formulario accesible: enlaza label, descripción y error con el control hijo
 * (inyecta `id`, `aria-invalid` y `aria-describedby`; si el control está anidado, p. ej. un
 * `SelectTrigger` dentro de `Controller`, lo toma del contexto). El error entra con animación de altura
 * controlada (sin saltos bruscos de layout).
 */
export function FormField({
  label,
  description,
  error,
  children,
  className,
  labelAside,
}: {
  label: ReactNode
  description?: ReactNode
  error?: string
  children: ReactElement<ControlProps>
  className?: string
  /** Contenido a la derecha del label (p. ej. enlace "¿Olvidaste tu contraseña?"). */
  labelAside?: ReactNode
}) {
  const id = useId()
  const controlId = `${id}-control`
  const labelId = `${id}-label`
  const descId = description ? `${id}-desc` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [descId, errorId].filter(Boolean).join(' ') || undefined

  const control = isValidElement(children)
    ? cloneElement(children, {
        id: controlId,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
      })
    : children

  return (
    <FormFieldContext.Provider
      value={{ id: controlId, labelId, invalid: Boolean(error), describedBy }}
    >
      {/* `content-start`: en una fila de rejilla la celda se estira al alto de la vecina (que
          tiene ayuda o error); sin esto la rejilla interna repartía ese alto y el control bajaba. */}
      <div className={cn('grid content-start gap-2', className)}>
        <div className="flex items-center justify-between gap-2">
          <Label id={labelId} htmlFor={controlId}>
            {label}
          </Label>
          {labelAside}
        </div>
        {control}
        {description && !error && (
          <p id={descId} className="text-muted-foreground text-xs">
            {description}
          </p>
        )}
        <AnimatePresence initial={false}>
          {error && (
            <m.p
              key="error"
              id={errorId}
              role="alert"
              className="overflow-hidden font-medium text-destructive text-xs"
              initial={{ opacity: 0, height: 0, y: -4 }}
              animate={{ opacity: 1, height: 'auto', y: 0 }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              {error}
            </m.p>
          )}
        </AnimatePresence>
      </div>
    </FormFieldContext.Provider>
  )
}
