import type { Permission } from '@inmobiliaria/contracts'
import type { useNavigate } from '@tanstack/react-router'
import { ACCOUNT_TAB_META } from '@/features/account/account-nav'
import { ACCOUNT_TABS } from '@/features/account/account-tabs'
import { APPOINTMENTS_SECTIONS } from '@/features/appointments/components/appointments-nav'
import { ASSISTANT_TAB_META } from '@/features/assistant-config/tab-meta'
import { ASSISTANT_TAB_VIEW, ASSISTANT_TABS } from '@/features/assistant-config/tabs'
import { CONNECTOR_TAB_META } from '@/features/connectors/connectors-nav'
import { CONNECTOR_TABS } from '@/features/connectors/connectors-tabs'
import { SETTINGS_TAB_META } from '@/features/settings/settings-nav'
import { SETTINGS_TABS } from '@/features/settings/settings-tab-ids'
import type { PaletteItem } from './palette-commands'

type Navigate = ReturnType<typeof useNavigate>

/**
 * Secciones de cada módulo en la paleta: «Configuración › General», «Conectores › Canales»,
 * «Mi cuenta › Seguridad», «Empleado IA › Conocimiento», «Citas › Agenda de visitas». Mismo
 * filtro de permisos que cada página: lo que el rol no ve no aparece. Solo salen al buscar.
 */
export function sectionPaletteItems({
  can,
  billingHidden,
  navigate,
  go,
}: {
  can: (p: Permission) => boolean
  billingHidden: boolean
  navigate: Navigate
  go: (fn: () => void) => () => void
}): PaletteItem[] {
  const visible = (view: Permission | undefined) => !view || can(view)
  const item = (
    id: string,
    module: string,
    meta: { label: string; icon: PaletteItem['icon']; keywords?: string },
    run: () => void,
  ): PaletteItem => ({
    id,
    label: `${module} › ${meta.label}`,
    group: 'Secciones',
    icon: meta.icon,
    keywords: `${module.toLowerCase()} ${meta.keywords ?? ''}`,
    run: go(run),
  })
  return [
    ...SETTINGS_TABS.filter(
      (t) => visible(SETTINGS_TAB_META[t].view) && !(t === 'billing' && billingHidden),
    ).map((t) =>
      item(`settings-${t}`, 'Configuración', SETTINGS_TAB_META[t], () => {
        void navigate({ to: '/settings', search: { tab: t } })
      }),
    ),
    ...CONNECTOR_TABS.filter((t) => visible(CONNECTOR_TAB_META[t].view)).map((t) =>
      item(`connectors-${t}`, 'Conectores', CONNECTOR_TAB_META[t], () => {
        void navigate({ to: '/conectores', search: { tab: t } })
      }),
    ),
    ...ASSISTANT_TABS.filter((t) => can(ASSISTANT_TAB_VIEW[t])).map((t) =>
      item(`assistant-${t}`, 'Empleado IA', ASSISTANT_TAB_META[t], () => {
        void navigate({ to: '/empleado-ia', search: t === 'flow' ? {} : { tab: t } })
      }),
    ),
    ...APPOINTMENTS_SECTIONS.filter((s) => s.to !== '/appointments' && visible(s.permission)).map(
      (s) =>
        item(`appointments-${s.to}`, 'Citas', s, () => {
          void navigate({ to: s.to })
        }),
    ),
    ...ACCOUNT_TABS.map((t) =>
      item(`account-${t}`, 'Mi cuenta', ACCOUNT_TAB_META[t], () => {
        void navigate({ to: '/mi-cuenta', search: { tab: t } })
      }),
    ),
  ]
}
