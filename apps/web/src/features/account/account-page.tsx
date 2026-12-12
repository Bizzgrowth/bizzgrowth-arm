import { Link } from '@tanstack/react-router'
import { type ComponentType, type LazyExoticComponent, lazy } from 'react'
import { SectionedPage, type SectionProps } from '@/components/shared/sectioned-page'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { TabSkeleton } from '@/features/settings/components/settings-section'
import { SETTINGS_ACCESS } from '@/features/settings/settings-tab-ids'
import { ACCOUNT_GROUPS, ACCOUNT_TAB_META } from './account-nav'
import type { AccountTab } from './account-tabs'

const TAB_COMPONENTS: Record<AccountTab, LazyExoticComponent<ComponentType<SectionProps>>> = {
  profile: lazy(() => import('./tabs/profile-tab')),
  security: lazy(() => import('./tabs/security-tab')),
  preferences: lazy(() => import('./tabs/preferences-tab')),
}

/**
 * Mi cuenta: perfil, seguridad y preferencias de quien inició sesión. Se abre desde el
 * menú de la cuenta (pie del menú lateral) y la paleta de comandos. Regla: lo que afecta a todo
 * el equipo va en Configuración; lo que es solo tuyo, aquí.
 */
export function AccountPage({
  tab,
  onTabChange,
}: {
  tab: AccountTab
  onTabChange: (tab: AccountTab) => void
}) {
  const can = useContractPermission()
  const seesSettings = SETTINGS_ACCESS.some((p) => can(p))
  return (
    <SectionedPage
      id="account"
      title="Mi cuenta"
      description={
        seesSettings ? (
          <>
            Lo que es solo tuyo. Lo que afecta a todo el equipo está en{' '}
            <Link
              to="/settings"
              search={{ tab: 'general' }}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Configuración
            </Link>
            .
          </>
        ) : (
          'Tu perfil, la seguridad de tu cuenta y cómo se ve el panel. Solo te afecta a ti.'
        )
      }
      navLabel="Sección de mi cuenta"
      groups={ACCOUNT_GROUPS}
      meta={ACCOUNT_TAB_META}
      current={tab}
      onChange={onTabChange}
      fallback={<TabSkeleton />}
      render={(t) => {
        const Comp = TAB_COMPONENTS[t]
        return <Comp canManage />
      }}
    />
  )
}
