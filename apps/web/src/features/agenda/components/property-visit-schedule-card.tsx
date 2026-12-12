import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarClock, Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useSetPropertyVisitSchedule, visitSchedulesQuery } from '../api'
import { summarizeWeek } from '../format'
import { VisitScheduleDialog } from './visit-schedule-dialog'

const TEAM = '__team__'

/**
 * Ficha de la propiedad › Horario de visitas: por defecto «igual al horario del equipo»;
 * se puede elegir un horario compartido (sala de ventas, edificio), editar sus días y horas o
 * crear uno propio. Aplica al instante en lo que ofrece el asistente.
 */
export function PropertyVisitScheduleCard({
  property,
}: {
  property: { id: string; title: string; propertyCode: string | null }
}) {
  const can = useContractPermission()
  const canEdit = can('properties:write')
  const schedules = useQuery(visitSchedulesQuery)
  const assign = useSetPropertyVisitSchedule(property.id)
  const [dialog, setDialog] = useState<'edit' | 'new' | null>(null)
  const current = schedules.data?.find((s) => s.properties.some((p) => p.id === property.id))
  const shared = (current?.properties.length ?? 0) - 1

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />
          Horario de visitas
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {schedules.isPending ? (
          <Skeleton className="h-9 w-full" />
        ) : (
          <>
            {canEdit ? (
              <Select
                value={current?.id ?? TEAM}
                onValueChange={(v) => assign.mutate({ visitScheduleId: v === TEAM ? null : v })}
                disabled={assign.isPending}
              >
                <SelectTrigger aria-label="Horario de visitas de la propiedad">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TEAM}>Igual al horario del equipo</SelectItem>
                  {(schedules.data ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                      {s.isActive ? '' : ' (desactivado)'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="font-medium">{current?.name ?? 'Igual al horario del equipo'}</p>
            )}
            {current ? (
              <div className="grid gap-1">
                {!current.isActive && (
                  <Badge variant="secondary" className="mb-1">
                    Desactivado: manda el horario del equipo
                  </Badge>
                )}
                <ul className="grid gap-0.5 text-muted-foreground">
                  {summarizeWeek(current.slots).map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
                {shared > 0 && (
                  <p className="text-muted-foreground text-xs">
                    Lo comparten {shared} propiedad(es) más: un cambio aplica a todas.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">
                Sin restricción propia: se agenda en el horario del equipo y de cada asesor.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {canEdit && current && (
                <Button variant="outline" size="sm" onClick={() => setDialog('edit')}>
                  <Pencil />
                  Editar días y horas
                </Button>
              )}
              {canEdit && !current && (
                <Button variant="outline" size="sm" onClick={() => setDialog('new')}>
                  <Plus />
                  Horario propio
                </Button>
              )}
              <Button asChild variant="ghost" size="sm">
                <Link to="/appointments/availability" search={{ propertyId: property.id }}>
                  Ver disponibilidad
                </Link>
              </Button>
            </div>
          </>
        )}
      </CardContent>
      {canEdit && (
        <VisitScheduleDialog
          schedule={dialog === 'edit' ? (current ?? null) : null}
          forProperty={dialog === 'new' ? property : undefined}
          open={dialog !== null}
          onOpenChange={(o) => !o && setDialog(null)}
        />
      )}
    </Card>
  )
}
