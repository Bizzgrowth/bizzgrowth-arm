import {
  type AiAlertTarget,
  TEAM_REPORT_WEEKDAY_LABELS,
  type TeamDailySummary,
} from '@inmobiliaria/contracts'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { TimeField } from '@/components/ui/time-field'
import { DayPicker, SwitchRow, TargetPicker } from './fields'

/** Bloque «Resumen diario» del formulario. */
export function DailyBlock({
  value,
  targets,
  timezone,
  disabled,
  onChange,
}: {
  value: TeamDailySummary
  targets: AiAlertTarget[]
  timezone: string
  disabled: boolean
  onChange: (patch: Partial<TeamDailySummary>) => void
}) {
  const off = disabled || !value.enabled
  return (
    <div className="grid gap-5 rounded-xl border p-4">
      <SwitchRow
        id="tr-daily"
        label="Resumen diario al equipo"
        hint="Cada mañana: clientes nuevos, citas de hoy y de mañana, chats esperando respuesta, escalaciones abiertas y las visitas del día. Sin IA: no gasta saldo."
        checked={value.enabled}
        disabled={disabled}
        onChange={(enabled) => onChange({ enabled })}
      />
      <div className="grid gap-5 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <div className="grid content-start gap-2">
          <Label htmlFor="tr-daily-time">Hora</Label>
          <TimeField
            id="tr-daily-time"
            value={value.time}
            step={15}
            disabled={off}
            onChange={(time) => onChange({ time })}
          />
          <span className="text-muted-foreground text-xs">
            Hora de {timezone.replace('_', ' ')}
          </span>
        </div>
        <DayPicker value={value.days} disabled={off} onChange={(days) => onChange({ days })} />
      </div>
      <TargetPicker
        idPrefix="tr-daily-target"
        legend="Quién lo recibe"
        hint="Elige el grupo del equipo o las personas. Debe haber al menos uno para encenderlo."
        targets={targets}
        value={value.targetIds}
        disabled={off}
        onChange={(targetIds) => onChange({ targetIds })}
      />
      <SwitchRow
        id="tr-daily-empty"
        label="Enviarlo aunque no haya novedades"
        hint="Apagado: si todo está en cero, ese día no se envía nada."
        checked={value.sendWhenEmpty}
        disabled={off}
        onChange={(sendWhenEmpty) => onChange({ sendWhenEmpty })}
      />
      <div className="grid gap-3">
        <SwitchRow
          id="tr-daily-demand"
          label="Una vez por semana, sumar «lo que piden y no hay»"
          hint="Lo que buscaron los clientes en los últimos 7 días y el Empleado IA no encontró."
          checked={value.includeDemand}
          disabled={off}
          onChange={(includeDemand) => onChange({ includeDemand })}
        />
        {value.includeDemand && (
          <div className="flex flex-wrap items-center gap-3 sm:pl-0">
            <Label htmlFor="tr-daily-demand-day" className="font-normal text-muted-foreground">
              El día
            </Label>
            <Select
              value={String(value.demandWeekday)}
              disabled={off}
              onValueChange={(v) => onChange({ demandWeekday: Number(v) })}
            >
              <SelectTrigger id="tr-daily-demand-day" className="h-9 w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {TEAM_REPORT_WEEKDAY_LABELS[d]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
    </div>
  )
}
