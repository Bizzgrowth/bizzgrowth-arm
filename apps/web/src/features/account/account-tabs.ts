/**
 * Pestañas de Mi cuenta (`/mi-cuenta?tab=…`). Sin Zod, iconos ni componentes: lo importa
 * `validateSearch` de la ruta (bundle inicial).
 */
export const ACCOUNT_TABS = ['profile', 'security', 'preferences'] as const
export type AccountTab = (typeof ACCOUNT_TABS)[number]

export function parseAccountSearch(search: Record<string, unknown>): { tab: AccountTab } {
  const tab = typeof search.tab === 'string' ? search.tab.trim().toLowerCase() : ''
  return {
    tab: (ACCOUNT_TABS as readonly string[]).includes(tab) ? (tab as AccountTab) : 'profile',
  }
}
