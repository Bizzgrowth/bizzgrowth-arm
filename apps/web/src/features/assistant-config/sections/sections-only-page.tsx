import { PageHeader } from '@/components/ui/page-header'
import { Tabs, TabsList } from '@/components/ui/tabs'
import { BotSwitch } from '../components/bot-switch'
import type { AssistantTab } from '../tabs'
import { AssistantSectionContents, AssistantTabTriggers } from './section-tabs'

/**
 * Empleado IA para quien NO configura el comportamiento (el asesor, que antes veía
 * Configuración › Documentos y el estado del Empleado IA): solo sus pestañas (Conocimiento) y el
 * estado en solo lectura. Nada del flujo, las versiones ni el consumo (la API responde 404).
 */
export function AssistantSectionsOnlyPage({
  tabs,
  current,
  onTabChange,
}: {
  tabs: readonly AssistantTab[]
  current: AssistantTab
  onTabChange: (tab: AssistantTab) => void
}) {
  return (
    <div className="grid grid-cols-1 gap-6">
      <PageHeader
        eyebrow="WhatsApp, Instagram y Messenger"
        title="Empleado IA"
        description="Lo que el Empleado IA consulta para responder. Su comportamiento lo ajusta un administrador."
        actions={<BotSwitch />}
      />
      <Tabs value={current} onValueChange={(v) => onTabChange(v as AssistantTab)}>
        <TabsList aria-label="Secciones del Empleado IA">
          <AssistantTabTriggers tabs={tabs} />
        </TabsList>
        <AssistantSectionContents tabs={tabs} />
      </Tabs>
    </div>
  )
}
