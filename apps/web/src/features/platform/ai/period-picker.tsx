import { ChevronLeft, ChevronRight } from 'lucide-react'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import {
  PERIOD_LABELS,
  type Period,
  type PeriodPreset,
  periodLabel,
  periodOf,
  shift,
  ymd,
} from './period'

const PRESETS: PeriodPreset[] = ['day', 'week', 'month', 'year', 'range']

/** Selector del período del gasto: Día, Semana, Mes, Año o Rango con fechas, y anterior/siguiente. */
export function PeriodPicker({
  value,
  onChange,
}: {
  value: Period
  onChange: (p: Period) => void
}) {
  const today = ymd(new Date())
  const pick = (preset: PeriodPreset) =>
    onChange(
      preset === 'range'
        ? { preset, from: value.from, to: value.to }
        : periodOf(preset, new Date()),
    )
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          label="Período"
          value={value.preset}
          onChange={pick}
          options={PRESETS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))}
        />
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Período anterior"
            onClick={() => onChange(shift(value, -1))}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <span className="min-w-32 text-center font-medium text-sm tabular-nums">
            {periodLabel(value)}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Período siguiente"
            disabled={value.to >= today}
            onClick={() => onChange(shift(value, 1))}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>
      {value.preset === 'range' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <DateField
            aria-label="Desde"
            value={value.from}
            max={value.to}
            clearable={false}
            onChange={(v) => v && onChange({ ...value, from: v })}
          />
          <DateField
            aria-label="Hasta"
            value={value.to}
            min={value.from}
            max={today}
            clearable={false}
            onChange={(v) => v && onChange({ ...value, to: v })}
          />
        </div>
      )}
    </div>
  )
}
