import {
  type AiAlertTarget,
  HOT_LEAD_SIGNAL_LABELS,
  HOT_LEAD_SIGNALS,
  type TeamHotLead,
} from '@inmobiliaria/contracts'
import { RangeField } from '@/features/settings/components/range-field'
import { SwitchRow, TargetPicker } from './fields'

/** Bloque «Cliente caliente» del formulario. */
export function HotLeadBlock({
  value,
  targets,
  disabled,
  onChange,
}: {
  value: TeamHotLead
  targets: AiAlertTarget[]
  disabled: boolean
  onChange: (patch: Partial<TeamHotLead>) => void
}) {
  const off = disabled || !value.enabled
  return (
    <div className="grid gap-5 rounded-xl border p-4">
      <SwitchRow
        id="tr-hot"
        label="Avisar cuando un cliente está caliente"
        hint="El asesor asignado recibe un aviso para llamarlo a tiempo. El mismo cliente no se repite en 24 horas."
        checked={value.enabled}
        disabled={disabled}
        onChange={(enabled) => onChange({ enabled })}
      />
      <div className="grid gap-2">
        <p className="font-medium text-sm">Señales que se miran</p>
        <ul className="grid gap-1.5 text-muted-foreground text-sm sm:grid-cols-2">
          {HOT_LEAD_SIGNALS.map((s) => (
            <li key={s} className="flex items-center gap-2">
              <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              {HOT_LEAD_SIGNAL_LABELS[s]}
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <RangeField
          id="tr-hot-min"
          label="Señales necesarias"
          value={value.minSignals}
          min={1}
          max={4}
          unit={value.minSignals === 1 ? 'señal' : 'señales'}
          disabled={off}
          onChange={(minSignals) => onChange({ minSignals })}
        />
        <RangeField
          id="tr-hot-window"
          label="Se miran los últimos"
          value={value.windowDays}
          min={2}
          max={14}
          unit="días"
          disabled={off}
          onChange={(windowDays) => onChange({ windowDays })}
        />
        <RangeField
          id="tr-hot-return"
          label="«Volvió a escribir»: días distintos"
          value={value.returnDays}
          min={2}
          max={7}
          unit="días"
          disabled={off}
          onChange={(returnDays) => onChange({ returnDays })}
        />
        <RangeField
          id="tr-hot-props"
          label="«Vio varias propiedades»: al menos"
          value={value.propertiesMin}
          min={2}
          max={10}
          unit="propiedades"
          disabled={off}
          onChange={(propertiesMin) => onChange({ propertiesMin })}
        />
      </div>
      <TargetPicker
        idPrefix="tr-hot-target"
        legend="Si no tiene asesor asignado"
        hint="Sin elegir ninguno, va a los destinos de «Atención» o al administrador."
        targets={targets}
        value={value.targetIds}
        disabled={off}
        onChange={(targetIds) => onChange({ targetIds })}
      />
    </div>
  )
}
