import type { VisitSchedule, VisitScheduleProperty } from '@inmobiliaria/contracts'
import { useEffect, useId, useMemo, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  draftToSlots,
  emptyWeek,
  slotsToDraft,
  validateWeek,
  type WeekDraft,
} from '@/features/owners/availability'
import { useSaveVisitSchedule } from '../api'
import { PropertyMultiPicker } from './property-multi-picker'
import { WeekEditor } from './week-editor'

/**
 * Crear o editar un horario de visitas: sala de ventas, apartamento modelo o edificio.
 * Nombre, días y franjas, activo y las propiedades que lo usan (todas a la vez). Con `forProperty`
 * (desde la ficha) la propiedad ya viene marcada.
 */
export function VisitScheduleDialog({
  schedule,
  forProperty,
  open,
  onOpenChange,
  onSaved,
}: {
  /** null = nuevo. */
  schedule: VisitSchedule | null
  forProperty?: VisitScheduleProperty
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: (s: VisitSchedule) => void
}) {
  const save = useSaveVisitSchedule()
  const [name, setName] = useState('')
  const [week, setWeek] = useState<WeekDraft>(emptyWeek)
  const [active, setActive] = useState(true)
  const [props, setProps] = useState<VisitScheduleProperty[]>([])
  const [dirty, setDirty] = useState(false)
  const errors = useMemo(() => validateWeek(week), [week])
  const id = useId()

  useEffect(() => {
    if (!open) return
    setName(schedule?.name ?? (forProperty ? `Visitas ${forProperty.title}`.slice(0, 80) : ''))
    setWeek(slotsToDraft(schedule?.slots ?? []))
    setActive(schedule?.isActive ?? true)
    setProps(schedule?.properties ?? (forProperty ? [forProperty] : []))
    setDirty(false)
  }, [open, schedule, forProperty])

  const mark =
    <T,>(fn: (v: T) => void) =>
    (v: T) => {
      fn(v)
      setDirty(true)
    }
  const nameError = name.trim().length < 2 ? 'Escribe un nombre (mínimo 2 caracteres)' : undefined
  const slots = draftToSlots(week)
  const invalid = Boolean(nameError) || Object.keys(errors).length > 0

  const onSave = () =>
    save.mutate(
      {
        id: schedule?.id ?? null,
        input: { name: name.trim(), slots, isActive: active, propertyIds: props.map((p) => p.id) },
      },
      {
        onSuccess: (s) => {
          setDirty(false)
          onSaved?.(s)
          onOpenChange(false)
        },
      },
    )

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      dirty={dirty}
      title={schedule ? 'Editar horario de visitas' : 'Nuevo horario de visitas'}
      description="Para una sala de ventas, un apartamento modelo o un edificio: el Empleado IA solo ofrece visitas a sus propiedades en estos días y horas."
      className="sm:max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancelar
          </Button>
          <Button onClick={onSave} disabled={invalid} loading={save.isPending}>
            Guardar horario
          </Button>
        </>
      }
    >
      <div className="grid gap-5 pb-2">
        <FormField label="Nombre" error={dirty ? nameError : undefined}>
          <Input
            value={name}
            onChange={(e) => mark(setName)(e.target.value)}
            placeholder="Sala de ventas Torre Norte"
            maxLength={80}
          />
        </FormField>
        <div className="flex items-start justify-between gap-4 rounded-xl border bg-muted/30 p-3">
          <div className="grid gap-1">
            <Label htmlFor={`${id}-active`}>Horario activo</Label>
            <p className="text-muted-foreground text-xs">
              {active
                ? 'Sus propiedades solo reciben visitas en estas franjas.'
                : 'Desactivado: sus propiedades usan el horario del equipo (se conserva para volver a activarlo).'}
            </p>
          </div>
          <Switch id={`${id}-active`} checked={active} onCheckedChange={mark(setActive)} />
        </div>
        <div className="grid gap-2">
          <h4 className="font-medium text-sm">Días y franjas de visita</h4>
          <WeekEditor week={week} errors={errors} onChange={mark(setWeek)} disabled={!active} />
        </div>
        <div className="grid gap-2">
          <h4 className="font-medium text-sm">Propiedades que lo usan ({props.length})</h4>
          <PropertyMultiPicker value={props} onChange={mark(setProps)} />
        </div>
      </div>
    </ResponsiveDialog>
  )
}
