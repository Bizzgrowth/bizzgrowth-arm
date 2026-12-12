import type { ReactNode } from 'react'
import { useFormFieldControl } from '@/components/ui/form-field'

/**
 * Valor de solo lectura dentro de un `FormField` (p. ej. el cliente de una cita que se edita).
 * No es un control: lo nombra la etiqueta del campo con `aria-labelledby` y se anuncia como un
 * grupo con su texto, en vez de dejar un `<label for>` apuntando a un `div`.
 */
export function ReadOnlyValue({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  const field = useFormFieldControl()
  return (
    <fieldset
      aria-labelledby={field?.labelId}
      className="flex h-10 items-center gap-2 min-w-0 rounded-lg border bg-muted px-3 text-sm"
    >
      {icon}
      {children}
    </fieldset>
  )
}
