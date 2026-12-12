import { normalizePhone } from '@inmobiliaria/contracts'
import { Phone } from 'lucide-react'
import type { ComponentProps } from 'react'
import { useFieldControlProps } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { formatPhone } from './formatters'

/**
 * Campo de teléfono (Colombia +57 por defecto). Acepta lo que escribe el usuario y muestra
 * debajo cómo quedará normalizado en E.164 (`normalizePhone` de contracts, la misma regla de la API).
 */
export function PhoneField({
  value,
  onChange,
  className,
  showPreview = true,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & {
  value: string
  onChange: (value: string) => void
  showPreview?: boolean
}) {
  // Dentro de un FormField (aunque haya un Controller en medio) la etiqueta lo nombra.
  const link = useFieldControlProps(props)
  const normalized = value.trim() ? normalizePhone(value) : null
  return (
    <div className="grid gap-1">
      <Input
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="300 123 4567"
        leading={<Phone />}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn('tabular-nums', className)}
        {...props}
        {...link}
      />
      {showPreview && value.trim() && (
        <span
          className={cn(
            'text-xs tabular-nums',
            normalized ? 'text-muted-foreground' : 'text-warning-foreground dark:text-warning',
          )}
        >
          {normalized ? `Se guardará como ${formatPhone(normalized)}` : 'Número incompleto'}
        </span>
      )}
    </div>
  )
}
