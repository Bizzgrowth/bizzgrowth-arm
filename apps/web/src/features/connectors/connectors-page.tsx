import { type ComponentType, type LazyExoticComponent, lazy } from 'react'
import { SectionedPage, type SectionProps, visibleGroups } from '@/components/shared/sectioned-page'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { TabSkeleton } from '@/features/settings/components/settings-section'
import { CONNECTOR_GROUPS, CONNECTOR_TAB_META } from './connectors-nav'
import type { ConnectorTab } from './connectors-tabs'

const TAB_COMPONENTS: Record<ConnectorTab, LazyExoticComponent<ComponentType<SectionProps>>> = {
  channels: lazy(() => import('@/features/channels/channels-tab')),
  integrations: lazy(() => import('./tabs/integrations-tab')),
  api: lazy(() => import('./tabs/api-keys-tab')),
}

/**
 * Conectores: canales de mensajería, integraciones y API keys con webhooks. Las secciones
 * sin permiso de lectura se ocultan; una sección oculta en la URL cae en la primera visible.
 * La IA de la plataforma (proveedores y cadena de modelos) sigue en la consola de plataforma.
 */
export function ConnectorsPage({
  tab,
  onTabChange,
}: {
  tab: ConnectorTab
  onTabChange: (tab: ConnectorTab) => void
}) {
  const can = useContractPermission()
  const groups = visibleGroups(CONNECTOR_GROUPS, CONNECTOR_TAB_META, can)
  const visible = groups.flatMap((g) => g.tabs)
  const current = visible.includes(tab) ? tab : (visible[0] ?? 'channels')
  return (
    <SectionedPage
      id="connectors"
      title="Conectores"
      description="Por dónde llegan tus clientes y con qué servicios se conecta tu inmobiliaria."
      navLabel="Sección de conectores"
      groups={groups}
      meta={CONNECTOR_TAB_META}
      current={current}
      onChange={onTabChange}
      fallback={<TabSkeleton />}
      render={(t) => {
        const Comp = TAB_COMPONENTS[t]
        const manage = CONNECTOR_TAB_META[t].manage
        return <Comp canManage={manage ? can(manage) : true} />
      }}
    />
  )
}
