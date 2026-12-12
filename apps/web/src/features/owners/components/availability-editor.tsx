import type { AvailabilityReplaceInput, AvailabilitySlotRow } from '@inmobiliaria/contracts'
import { useId, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { WeekEditor } from '@/features/agenda/components/week-editor'
import {
  DISPLAY_DAYS,
  draftToSlots,
  slotsToDraft,
  validateWeek,
  type WeekDraft,
} from '../availability'

/**
 * Editor de disponibilidad semanal: franjas por día (agregar/quitar), copia a días hábiles y
 * validación en vivo (fin > inicio, sin cruces). Se guarda TODO en una sola petición.
 */
export function AvailabilityEditor({
  slots,
  requiresVisitApproval,
  saving = false,
  onSave,
  onCancel,
}: {
  slots: readonly Pick<AvailabilitySlotRow, 'dayOfWeek' | 'startTime' | 'endTime'>[]
  requiresVisitApproval: boolean
  saving?: boolean
  onSave: (input: AvailabilityReplaceInput) => void
  onCancel: () => void
}) {
  const [week, setWeek] = useState<WeekDraft>(() => slotsToDraft(slots))
  const [approval, setApproval] = useState(requiresVisitApproval)
  const errors = useMemo(() => validateWeek(week), [week])
  const errorCount = Object.keys(errors).length
  const id = useId()

  const total = DISPLAY_DAYS.reduce<number>((n, d) => n + (week[d]?.length ?? 0), 0)

  return (
    <div className="grid gap-4">
      <WeekEditor week={week} onChange={setWeek} errors={errors} />

      <div className="flex items-start justify-between gap-4 rounded-xl border bg-muted/30 p-3">
        <div className="grid gap-1">
          <Label htmlFor={`${id}-approval`}>Requiere aprobar las visitas</Label>
          <p className="text-muted-foreground text-xs">
            Sin franjas, las citas quedan abiertas en cualquier horario.
          </p>
        </div>
        <Switch id={`${id}-approval`} checked={approval} onCheckedChange={setApproval} />
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {errorCount > 0
            ? `Corrige ${errorCount} franja(s) para guardar`
            : `${total} franja(s) en la semana`}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Cancelar
          </Button>
          <Button
            onClick={() => onSave({ slots: draftToSlots(week), requiresVisitApproval: approval })}
            disabled={errorCount > 0}
            loading={saving}
          >
            Guardar disponibilidad
          </Button>
        </div>
      </div>
    </div>
  )
}
