import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Clock, Settings2 } from 'lucide-react'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { SettingsSection } from '@/features/settings/components/settings-section'
import { tenantQuery } from '@/features/settings/queries'
import { summarizeWeek, teamWeek } from '../format'
import { AdvisorsSection } from './advisors-section'
import { SpecialDatesSection } from './special-dates-section'
import { VisitSchedulesSection } from './visit-schedules-section'

/**
 * Citas › Agenda de visitas (antes en Configuración): TODO lo que define cuándo se
 * pueden agendar visitas, editable sin tocar código y con efecto inmediato en lo que ofrece el
 * asistente. Capas: horario del equipo (General), de cada asesor (con bloqueos), de cada inmueble
 * o proyecto y fechas especiales. La vista combinada está en Citas › Disponibilidad.
 */
export default function AgendaTab({ canManage }: SectionProps) {
  const tenant = useQuery(tenantQuery)
  const hours = tenant.data?.settings.working_hours
  const teamSummary = hours ? summarizeWeek(teamWeek(hours)) : []
  return (
    <div className="grid gap-6">
      <SettingsSection
        title="Horario del equipo"
        description="El horario base: lo usan los asesores y las propiedades que no tienen uno propio."
      >
        <div className="flex flex-col gap-4 rounded-xl border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Clock className="size-5" aria-hidden="true" />
            </span>
            {tenant.isPending ? (
              <Skeleton className="h-4 w-56" />
            ) : (
              <ul className="grid gap-0.5 text-sm">
                {teamSummary.map((l) => (
                  <li key={l} className="font-medium">
                    {l}
                  </li>
                ))}
                <li className="text-muted-foreground text-xs">
                  Cada cambio aplica al instante en lo que ofrece el Empleado IA.
                </li>
              </ul>
            )}
          </div>
          {canManage && (
            <Button asChild variant="ghost" size="sm" className="self-start sm:self-center">
              <Link to="/settings" search={{ tab: 'general' }}>
                <Settings2 />
                Cambiar en General
              </Link>
            </Button>
          )}
        </div>
      </SettingsSection>
      <AdvisorsSection teamSummary={teamSummary} />
      <VisitSchedulesSection />
      <SpecialDatesSection />
    </div>
  )
}
