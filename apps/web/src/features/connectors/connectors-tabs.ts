import type { Permission } from '@inmobiliaria/contracts'

/**
 * Pestañas de Conectores (`/conectores?tab=…`) y el permiso para ver cada una. Sin Zod,
 * iconos ni componentes: lo importan `validateSearch` de la ruta y el menú lateral (bundle inicial).
 */
export const CONNECTOR_TABS = ['channels', 'integrations', 'api'] as const
export type ConnectorTab = (typeof CONNECTOR_TABS)[number]

export function parseConnectorsSearch(search: Record<string, unknown>): { tab: ConnectorTab } {
  const tab = typeof search.tab === 'string' ? search.tab.trim().toLowerCase() : ''
  return {
    tab: (CONNECTOR_TABS as readonly string[]).includes(tab) ? (tab as ConnectorTab) : 'channels',
  }
}

/**
 * Canales exige `settings:read` (el asesor lo ve en solo lectura). Solo lectura tiene
 * `whatsapp:read` para la bandeja de conversaciones, no para esta sección.
 */
export const CONNECTOR_TAB_VIEW: Record<ConnectorTab, Permission> = {
  channels: 'settings:read',
  integrations: 'integrations:manage',
  api: 'api_keys:manage',
}

/** Permisos que dan acceso a Conectores (al menos una sección visible). */
export const CONNECTORS_ACCESS: readonly Permission[] = [
  ...new Set(Object.values(CONNECTOR_TAB_VIEW)),
]
