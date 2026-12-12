import { Link } from '@tanstack/react-router'
import { type ComponentType, type LazyExoticComponent, lazy } from 'react'
import { SectionedPage, type SectionProps, visibleGroups } from '@/components/shared/sectioned-page'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { useBillingHidden } from '@/features/billing/visibility'
import { TabSkeleton } from './components/settings-section'
import { SETTINGS_GROUPS, SETTINGS_TAB_META } from './settings-nav'
import type { SettingsTab } from './settings-tab-ids'

type TabComponent = LazyExoticComponent<ComponentType<SectionProps>>

// Cada sección es su propio chunk: solo se descarga la que se abre.
const TAB_COMPONENTS: Record<SettingsTab, TabComponent> = {
  general: lazy(() => import('./tabs/general-tab')),
  team: lazy(() => import('./tabs/team-tab')),
  notifications: lazy(() => import('./tabs/notifications-tab')),
  inbox: lazy(() => import('@/features/inbox/settings/inbox-settings-tab')),
  privacy: lazy(() => import('./tabs/privacy-tab')),
  billing: lazy(() => import('./tabs/billing-tab')),
}

/** Secciones de Configuración que el rol puede ver (Facturación se oculta sin planes). */
export function useSettingsGroups() {
  const can = useContractPermission()
  // Alianza sin planes: sin Stripe y con límites de plan apagados, Facturación no tiene contenido.
  const billingHidden = useBillingHidden(can('billing:read'))
  return visibleGroups(SETTINGS_GROUPS, SETTINGS_TAB_META, can, (t) => {
    return t === 'billing' && billingHidden
  })
}

/**
 * Configuración: SOLO lo que afecta a toda la inmobiliaria. Lo personal vive en Mi cuenta.
 * La ruta exige ver al menos una sección (`SETTINGS_ACCESS`); una sección sin permiso cae en la
 * primera visible, igual que una inexistente (no se revela que existe).
 */
export function SettingsPage({
  tab,
  onTabChange,
}: {
  tab: SettingsTab
  onTabChange: (tab: SettingsTab) => void
}) {
  const can = useContractPermission()
  const groups = useSettingsGroups()
  const visible = groups.flatMap((g) => g.tabs)
  const current = visible.includes(tab) ? tab : (visible[0] ?? 'general')
  return (
    <SectionedPage
      id="settings"
      title="Configuración"
      description={
        <>
          Lo que afecta a todo el equipo. Lo que es solo tuyo (perfil, contraseña, tema) está en{' '}
          <Link
            to="/mi-cuenta"
            search={{ tab: 'profile' }}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Mi cuenta
          </Link>
          .
        </>
      }
      navLabel="Sección de configuración"
      groups={groups}
      meta={SETTINGS_TAB_META}
      current={current}
      onChange={onTabChange}
      fallback={<TabSkeleton />}
      render={(t) => {
        const Comp = TAB_COMPONENTS[t]
        const manage = SETTINGS_TAB_META[t].manage
        return <Comp canManage={manage ? can(manage) : true} />
      }}
    />
  )
}
