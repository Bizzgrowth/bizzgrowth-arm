import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  draftToSlots,
  emptyWeek,
  slotsToDraft,
  validateWeek,
  type WeekDraft,
} from '@/features/owners/availability'
import { advisorAvailabilityQuery, useSaveAdvisorAvailability } from '../api'
import { summarizeWeek } from '../format'
import { AdvisorBlocks } from './advisor-blocks'
import { WeekEditor } from './week-editor'

/**
 * Horario de visitas de un asesor: sus días y franjas (o el horario del equipo) y sus
 * bloqueos. El admin edita el de cualquiera (`/v1/team/:id`); el asesor, el suyo (`me`).
 * Desactivar el horario propio conserva las franjas y vuelve a mandar el del equipo.
 */
export function AdvisorScheduleDialog({
  userId,
  name,
  teamSummary,
  open,
  onOpenChange,
  canEdit,
}: {
  userId: string | 'me'
  name: string
  teamSummary: string[]
  open: boolean
  onOpenChange: (open: boolean) => void
  canEdit: boolean
}) {
  const query = useQuery({ ...advisorAvailabilityQuery(userId), enabled: open })
  const save = useSaveAdvisorAvailability(userId)
  const [week, setWeek] = useState<WeekDraft>(emptyWeek)
  const [own, setOwn] = useState(false)
  const [dirty, setDirty] = useState(false)
  const errors = useMemo(() => validateWeek(week), [week])
  const errorCount = Object.keys(errors).length
  const id = useId()

  useEffect(() => {
    if (!open || !query.data) return
    setWeek(slotsToDraft(query.data.slots))
    setOwn(!query.data.usesTeamHours)
    setDirty(false)
  }, [open, query.data])

  const slots = draftToSlots(week)
  const onSave = () =>
    save.mutate(
      { slots, active: own },
      {
        onSuccess: () => {
          setDirty(false)
          onOpenChange(false)
        },
      },
    )

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      dirty={dirty}
      title={`Horario de visitas de ${name}`}
      description="Los días y horas en que puede atender visitas. El Empleado IA solo ofrece cupos dentro de este horario."
      className="sm:max-w-2xl"
      footer={
        canEdit && (
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>
              Cancelar
            </Button>
            <Button
              onClick={onSave}
              disabled={!query.data || (own && errorCount > 0)}
              loading={save.isPending}
            >
              Guardar horario
            </Button>
          </>
        )
      }
    >
      {query.isPending ? (
        <div className="grid gap-2" role="status" aria-label="Cargando">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <div className="grid gap-5 pb-2">
          <div className="flex items-start justify-between gap-4 rounded-xl border bg-muted/30 p-3">
            <div className="grid gap-1">
              <Label htmlFor={`${id}-own`}>Usar un horario propio</Label>
              <p className="text-muted-foreground text-xs">
                {own
                  ? 'Solo se agendan visitas en las franjas de abajo.'
                  : `Usa el horario del equipo: ${teamSummary.join(' · ')}.`}
              </p>
            </div>
            <Switch
              id={`${id}-own`}
              checked={own}
              disabled={!canEdit}
              onCheckedChange={(v) => {
                setOwn(v)
                setDirty(true)
              }}
            />
          </div>
          {own &&
            (canEdit ? (
              <WeekEditor
                week={week}
                errors={errors}
                onChange={(w) => {
                  setWeek(w)
                  setDirty(true)
                }}
              />
            ) : (
              <ul className="grid gap-1 text-sm">
                {summarizeWeek(slots).map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            ))}
          <Separator />
          <div className="grid gap-3">
            <div className="grid gap-1">
              <h4 className="font-medium text-sm">Bloqueos</h4>
              <p className="text-muted-foreground text-xs">
                Vacaciones, reuniones o permisos: en esas horas no se le agendan visitas.
              </p>
            </div>
            <AdvisorBlocks userId={userId} blocks={query.data.blocks} canEdit={canEdit} />
          </div>
        </div>
      )}
    </ResponsiveDialog>
  )
}
