import { useContractPermission } from '@/components/shared/use-contract-permission'
import { PageHeader } from '@/components/ui/page-header'
import { AppointmentsNav } from '@/features/appointments/components/appointments-nav'
import AgendaTab from './agenda-tab'

/**
 * Citas › Agenda de visitas (antes Configuración › Agenda de visitas): horario de cada
 * asesor, de cada inmueble o proyecto y fechas especiales. Mismos permisos que antes: la ve quien
 * tiene `settings:read` (la ruta lo exige) y la cambia quien tiene `settings:manage` (cada asesor
 * edita además su propio horario, lo decide la API).
 */
export function AgendaPage() {
  const can = useContractPermission()
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="Agenda de visitas"
        description="Cuándo se pueden agendar visitas: el Empleado IA solo ofrece horas dentro de estas reglas. Cada cambio aplica al instante."
      />
      <AppointmentsNav />
      <AgendaTab canManage={can('settings:manage')} />
    </div>
  )
}
