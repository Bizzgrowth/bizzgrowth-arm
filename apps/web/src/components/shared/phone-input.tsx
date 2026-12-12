import { Phone } from 'lucide-react'
import { type ChangeEvent, useEffect, useState } from 'react'
import { useFieldControlProps } from '@/components/ui/form-field'
import { inputClasses } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** Indicativos frecuentes (Colombia primero). `digits` = longitud típica del número nacional. */
export const PHONE_COUNTRIES = [
  { code: '57', iso: 'CO', name: 'Colombia', flag: '🇨🇴', digits: 10 },
  { code: '52', iso: 'MX', name: 'México', flag: '🇲🇽', digits: 10 },
  { code: '1', iso: 'US', name: 'Estados Unidos', flag: '🇺🇸', digits: 10 },
  { code: '34', iso: 'ES', name: 'España', flag: '🇪🇸', digits: 9 },
  { code: '593', iso: 'EC', name: 'Ecuador', flag: '🇪🇨', digits: 9 },
  { code: '51', iso: 'PE', name: 'Perú', flag: '🇵🇪', digits: 9 },
  { code: '58', iso: 'VE', name: 'Venezuela', flag: '🇻🇪', digits: 10 },
  { code: '507', iso: 'PA', name: 'Panamá', flag: '🇵🇦', digits: 8 },
  { code: '56', iso: 'CL', name: 'Chile', flag: '🇨🇱', digits: 9 },
  { code: '54', iso: 'AR', name: 'Argentina', flag: '🇦🇷', digits: 10 },
] as const

const BY_LENGTH = [...PHONE_COUNTRIES].sort((a, b) => b.code.length - a.code.length)

/** Separa un E.164 en indicativo + número nacional. Sin `+` se asume el indicativo por defecto. */
export function splitPhone(value: string, defaultCode = '57'): { code: string; national: string } {
  const v = value.trim()
  if (!v.startsWith('+')) return { code: defaultCode, national: v.replace(/\D/g, '') }
  const digits = v.slice(1).replace(/\D/g, '')
  const match = BY_LENGTH.find((c) => digits.startsWith(c.code))
  if (!match) return { code: defaultCode, national: digits }
  return { code: match.code, national: digits.slice(match.code.length) }
}

/** `3001234567` → `300 123 4567` (agrupación legible, solo visual). */
export function formatNational(national: string, code: string): string {
  const d = national.replace(/\D/g, '')
  if (code === '57' && d.length > 3) {
    return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 10)].filter(Boolean).join(' ')
  }
  return d.replace(/(\d{3})(?=\d)/g, '$1 ')
}

/** Muestra un E.164 de forma legible: `+57 300 123 4567`. */
export function formatPhone(value: string | null | undefined): string {
  if (!value) return ''
  if (!value.startsWith('+')) return value
  const { code, national } = splitPhone(value)
  return `+${code} ${formatNational(national, code)}`
}

export interface PhoneInputProps {
  /** E.164 (`+573001234567`) o vacío. */
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  id?: string
  name?: string
  disabled?: boolean
  placeholder?: string
  defaultCountryCode?: string
  className?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
  'aria-label'?: string
}

/**
 * Teléfono con indicativo separado del número (corrige O-1/L-1 de v1: el `+57` ya no cuenta
 * dentro de los 10 dígitos). Emite E.164 (`+57` + número) o `''` si está vacío. La validación
 * final la hace `phoneE164Schema` de contracts.
 */
export function PhoneInput({
  value,
  onChange,
  onBlur,
  id,
  name,
  disabled,
  placeholder,
  defaultCountryCode = '57',
  className,
  ...aria
}: PhoneInputProps) {
  // Dentro de un FormField (aunque haya un Controller en medio) la etiqueta lo nombra.
  const link = useFieldControlProps({ id, ...aria })
  const parsed = splitPhone(value, defaultCountryCode)
  const [code, setCode] = useState(parsed.code)

  // Si cambia el valor desde fuera (reset del formulario) se sincroniza el indicativo.
  useEffect(() => {
    if (value.startsWith('+')) setCode(splitPhone(value, defaultCountryCode).code)
  }, [value, defaultCountryCode])

  const country = PHONE_COUNTRIES.find((c) => c.code === code)
  const maxDigits = (country?.digits ?? 12) + 2

  const emit = (nextCode: string, national: string) => {
    const digits = national.replace(/\D/g, '').slice(0, maxDigits)
    onChange(digits ? `+${nextCode}${digits}` : '')
  }

  const onNumber = (e: ChangeEvent<HTMLInputElement>) => {
    let raw = e.target.value.trim()
    // Pegado de un número completo con indicativo: se respeta.
    if (raw.startsWith('+') || raw.startsWith('00')) {
      raw = raw.startsWith('00') ? `+${raw.slice(2)}` : raw
      const next = splitPhone(raw, code)
      setCode(next.code)
      emit(next.code, next.national)
      return
    }
    emit(code, raw)
  }

  return (
    <div className={cn('flex w-full min-w-0', className)}>
      <div className="relative">
        <select
          id={link.id ? `${link.id}-country` : undefined}
          value={code}
          disabled={disabled}
          onChange={(e) => {
            setCode(e.target.value)
            emit(e.target.value, parsed.national)
          }}
          className={cn(
            inputClasses,
            'w-[5.75rem] appearance-none rounded-r-none border-r-0 pr-6 pl-2.5 tabular-nums',
          )}
          aria-label="Indicativo del país"
        >
          {PHONE_COUNTRIES.map((c) => (
            <option key={c.iso} value={c.code}>
              {c.flag} +{c.code}
            </option>
          ))}
        </select>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-muted-foreground text-xs"
        >
          ▾
        </span>
      </div>
      <div className="relative min-w-0 flex-1">
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground">
          <Phone className="size-4" aria-hidden="true" />
        </span>
        <input
          name={name}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          disabled={disabled}
          value={formatNational(parsed.national, code)}
          onChange={onNumber}
          onBlur={onBlur}
          placeholder={placeholder ?? (code === '57' ? '300 123 4567' : 'Número')}
          className={cn(inputClasses, 'rounded-l-none pl-9 tabular-nums')}
          {...aria}
          {...link}
        />
      </div>
    </div>
  )
}
