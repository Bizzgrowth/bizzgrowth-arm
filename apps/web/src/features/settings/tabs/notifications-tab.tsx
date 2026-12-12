import type { SectionProps } from '@/components/shared/sectioned-page'
import { TargetsManager } from '@/features/ai-alerts/targets-manager'
import { CopilotSection } from '@/features/copilot/copilot-section'
import { TeamReportsSection } from '@/features/team-reports/team-reports-section'
import { SettingsSection } from '../components/settings-section'
import { StaffNoticesSection } from '../components/staff-notices-section'

/**
 * Configuración › Notificaciones (solo el admin): a quién avisa el Empleado IA (correo, celular o
 * grupo de WhatsApp del número conectado) y de qué: citas, atención del equipo y fallas de
 * la IA. Con destinos de un tema, esos avisos van a ellos en vez del asesor asignado.
 * Además, quién puede usar el copiloto del equipo en el grupo marcado con ese tema.
 * Resumen diario y alerta de cliente caliente por esos mismos destinos.
 */
export default function NotificationsTab({ canManage }: SectionProps) {
  return (
    <div className="grid gap-6">
      <SettingsSection
        title="Avisos al equipo"
        description="A quién avisa el Empleado IA y de qué: citas agendadas o cambiadas, clientes que piden una persona y fallas de la IA. Si eliges un grupo de WhatsApp para un tipo de aviso, esos avisos le llegan a todo el grupo en vez del asesor asignado; sin destinos, siguen yendo al asesor o al administrador. Los WhatsApp salen por tu número conectado."
      >
        <TargetsManager scope="tenant" />
      </SettingsSection>
      <TeamReportsSection canManage={canManage} />
      <CopilotSection />
      <StaffNoticesSection canManage={canManage} />
    </div>
  )
}
