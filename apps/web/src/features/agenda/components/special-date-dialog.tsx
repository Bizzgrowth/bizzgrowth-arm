import type { SpecialDate, SpecialDateKind } from '@inmobiliaria/contracts'
import { CalendarCheck, CalendarX } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { TimeField } from '@/components/ui/time-field'
import { useSaveSpecialDate } from '../api'
import { todayInBogota } from '../format'

const KINDS = [
  { value: 'closed', label: 'Cerrado', icon: CalendarX },
  { value: 'open', label: 'Apertura especial', icon: CalendarCheck },
] as const

/**
 * Crear o editar una fecha especial de la inmobiliaria: un día CERRADO (24 y 31 de
 * diciembre, inventario) o una APERTURA especial con horario (un domingo de feria). Una por fecha.
 */
export function SpecialDateDialog({
  value,
  open,
  onOpenChange,
}: {
  /** null = nueva. */
  value: SpecialDate | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const save = useSaveSpecialDate()
  const today = todayInBogota()
  const [date, setDate] = useState<string | undefined>(today)
  const [kind, setKind] = useState<SpecialDateKind>('closed')
  const [start, setStart] = useState('10:00')
  const [end, setEnd] = useState('16:00')
  const [note, setNote] = useState('')
  const [active, setActive] = useState(true)
  const id = useId()

  useEffect(() => {
    if (!open) return
    setDate(value?.date ?? today)
    setKind(value?.kind ?? 'closed')
    setStart(value?.startTime ?? '10:00')
    setEnd(value?.endTime ?? '16:00')
    setNote(value?.note ?? '')
    setActive(value?.isActive ?? true)
  }, [open, value, today])

  const hoursError =
    kind === 'open' && end <= start ? 'La hora final debe ser posterior' : undefined
  const invalid = !date || Boolean(hoursError)

  const onSave = () => {
    if (!date || invalid) return
    save.mutate(
      {
        date,
        input: {
          kind,
          startTime: kind === 'open' ? start : null,
          endTime: kind === 'open' ? end : null,
          note: note.trim() || null,
          isActive: active,
        },
      },
      { onSuccess: () => onOpenChange(false) },
    )
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      dirty="auto"
      title={value ? 'Editar fecha especial' : 'Nueva fecha especial'}
      description="Aplica a toda la inmobiliaria y al instante: el Empleado IA no ofrece visitas un día cerrado y sí en una apertura especial."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancelar
          </Button>
          <Button onClick={onSave} disabled={invalid} loading={save.isPending}>
            Guardar fecha
          </Button>
        </>
      }
    >
      <div className="grid gap-5 pb-2">
        <FormField label="Fecha">
          <DateField
            value={date}
            onChange={setDate}
            min={today}
            clearable={false}
            disabled={Boolean(value)}
          />
        </FormField>
        <div className="grid gap-2">
          <span className="font-medium text-sm">Ese día</span>
          <SegmentedControl label="Tipo de fecha" value={kind} onChange={setKind} options={KINDS} />
        </div>
        {kind === 'open' && (
          <FormField label="Horario de visitas ese día" error={hoursError}>
            <div className="flex items-center gap-2">
              <TimeField value={start} onChange={setStart} aria-label="Desde" className="w-36" />
              <span className="text-muted-foreground text-sm" aria-hidden="true">
                a
              </span>
              <TimeField value={end} onChange={setEnd} aria-label="Hasta" className="w-36" />
            </div>
          </FormField>
        )}
        <FormField label="Nota (opcional)">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={kind === 'open' ? 'Feria inmobiliaria' : 'Nochebuena'}
            maxLength={200}
          />
        </FormField>
        <div className="flex items-start justify-between gap-4 rounded-xl border bg-muted/30 p-3">
          <div className="grid gap-1">
            <Label htmlFor={`${id}-active`}>Activa</Label>
            <p className="text-muted-foreground text-xs">
              Desactívala para que no aplique sin borrarla.
            </p>
          </div>
          <Switch id={`${id}-active`} checked={active} onCheckedChange={setActive} />
        </div>
      </div>
    </ResponsiveDialog>
  )
}
