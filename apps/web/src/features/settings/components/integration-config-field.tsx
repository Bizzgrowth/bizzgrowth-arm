import { SegmentedControl } from '@/components/shared/segmented-control'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { ConfigField } from '../integration-fields'

/* Un campo de `config` del panel de una integración (texto, número, URL, opciones o sí/no). */

export type ConfigDraft = Record<string, string | boolean>

const Optional = () => <span className="font-normal text-muted-foreground">(opcional)</span>

export function IntegrationConfigField({
  field: f,
  fid,
  value,
  error,
  onChange,
}: {
  field: ConfigField
  fid: string
  value: string | boolean | undefined
  error?: string
  onChange: (value: string | boolean) => void
}) {
  if (f.type === 'boolean') {
    return (
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={fid} className="font-normal">
          {f.label}
        </Label>
        <Switch id={fid} checked={value === true} onCheckedChange={onChange} />
      </div>
    )
  }
  const hintId = f.description ? `${fid}-hint` : ''
  const errorId = error ? `${fid}-error` : ''
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
  const hint = f.description && (
    <p id={hintId} className="text-muted-foreground text-xs">
      {f.description}
    </p>
  )
  const errorText = error && (
    <p id={errorId} role="alert" className="font-medium text-destructive text-xs">
      {error}
    </p>
  )

  if (f.type === 'choice') {
    return (
      <div className="grid gap-2">
        <span className="font-medium text-sm leading-none">{f.label}</span>
        <SegmentedControl
          label={f.label}
          value={String(value ?? '')}
          onChange={(v) => onChange(v)}
          options={(f.options ?? []).map((o) => ({ value: String(o.value), label: o.label }))}
        />
        {hint}
        {errorText}
      </div>
    )
  }

  return (
    <div className="grid gap-2">
      <Label htmlFor={fid}>
        {f.label}
        {f.optional && <Optional />}
      </Label>
      <Input
        id={fid}
        type={f.type === 'number' ? 'number' : f.type === 'url' ? 'url' : 'text'}
        inputMode={f.type === 'number' ? 'numeric' : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={f.placeholder}
        value={String(value ?? '')}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => {
          if (f.normalize && e.target.value) onChange(f.normalize(e.target.value))
        }}
      />
      {hint}
      {errorText}
    </div>
  )
}
