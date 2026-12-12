import type { Permission } from '@inmobiliaria/contracts'
import { type ComponentType, type LazyExoticComponent, lazy, Suspense } from 'react'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { TabsContent, TabsTrigger } from '@/components/ui/tabs'
import { TabSkeleton } from '@/features/settings/components/settings-section'
import { ASSISTANT_TAB_META } from '../tab-meta'
import { ASSISTANT_TAB_VIEW, ASSISTANT_TABS, type AssistantTab } from '../tabs'

/** Pestañas que el rol puede ver, en el orden del módulo. */
export function useAssistantTabs(): AssistantTab[] {
  const can = useContractPermission()
  return ASSISTANT_TABS.filter((t) => can(ASSISTANT_TAB_VIEW[t]))
}

export function AssistantTabTriggers({ tabs }: { tabs: readonly AssistantTab[] }) {
  return tabs.map((t) => {
    const { icon: Icon, label } = ASSISTANT_TAB_META[t]
    return (
      <TabsTrigger key={t} value={t}>
        <Icon />
        {label}
      </TabsTrigger>
    )
  })
}

// Secciones de datos de la empresa (no se versionan: cada cambio aplica al instante). Chunks
// propios: solo se descargan al abrirlas.
const SECTIONS: Partial<
  Record<
    AssistantTab,
    {
      Comp: LazyExoticComponent<ComponentType<SectionProps>>
      manage: Permission
    }
  >
> = {
  voice: { Comp: lazy(() => import('./voice-tab')), manage: 'assistant:configure' },
  messages: { Comp: lazy(() => import('./messages-tab')), manage: 'assistant:configure' },
  knowledge: { Comp: lazy(() => import('./knowledge-tab')), manage: 'documents:write' },
  automations: { Comp: lazy(() => import('./automations-tab')), manage: 'automations:manage' },
}

/** Contenido de Conocimiento y Automatizaciones (las que el rol ve). */
export function AssistantSectionContents({ tabs }: { tabs: readonly AssistantTab[] }) {
  const can = useContractPermission()
  return tabs.map((t) => {
    const section = SECTIONS[t]
    if (!section) return null
    return (
      <TabsContent key={t} value={t} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
        <Suspense fallback={<TabSkeleton />}>
          <section.Comp canManage={can(section.manage)} />
        </Suspense>
      </TabsContent>
    )
  })
}
