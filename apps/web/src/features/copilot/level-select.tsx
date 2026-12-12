import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/** Los dos niveles de una persona autorizada del copiloto. */
export type MemberLevel = 'query' | 'edit'

export const LEVEL_LABELS: Record<MemberLevel, string> = {
  query: 'Solo consultar',
  edit: 'Consultar y hacer cambios',
}

export function LevelSelect({
  value,
  onChange,
  disabled,
  label,
}: {
  value: MemberLevel
  onChange: (v: MemberLevel) => void
  disabled?: boolean
  /** Nombre accesible cuando no hay etiqueta visible (fila de la lista). */
  label?: string
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as MemberLevel)} disabled={disabled}>
      {/* En la fila de la lista va junto al «⋯» (32 px): mismo alto; en el formulario, el normal. */}
      <SelectTrigger size={label ? 'sm' : 'default'} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(LEVEL_LABELS) as MemberLevel[]).map((k) => (
          <SelectItem key={k} value={k}>
            {LEVEL_LABELS[k]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
