import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'

/** Valor numérico con deslizador y su unidad (Configuración › Bandeja, › WhatsApp). */
export function RangeField({
  id,
  label,
  value,
  min,
  max,
  unit,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: number
  min: number
  max: number
  unit: string
  disabled: boolean
  onChange: (v: number) => void
}) {
  return (
    <div className="grid gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id}>{label}</Label>
        <span className="shrink-0 whitespace-nowrap rounded-full bg-muted px-2.5 py-0.5 font-medium text-sm tabular-nums">
          {value} {unit}
        </span>
      </div>
      <Slider
        id={id}
        value={[value]}
        min={min}
        max={max}
        step={1}
        disabled={disabled}
        onValueChange={([v]) => v !== undefined && onChange(v)}
        aria-label={label}
      />
    </div>
  )
}
