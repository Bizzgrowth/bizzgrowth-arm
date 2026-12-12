import { queryKeys } from '@/lib/query-keys'

type Filters = Record<string, unknown>

/** Claves de TanStack Query de Configuración (reusa `queryKeys` donde ya existen). */
export const settingsKeys = {
  tenant: () => queryKeys.tenant.settings(),
  users: queryKeys.users,
  whatsapp: {
    all: ['whatsapp'] as const,
    channels: () => ['whatsapp', 'channels'] as const,
    status: (id: string) => ['whatsapp', 'status', id] as const,
  },
  integrations: {
    all: ['integrations'] as const,
    list: () => ['integrations', 'list'] as const,
  },
  automations: {
    all: ['automations'] as const,
    list: () => ['automations', 'list'] as const,
  },
  excluded: {
    all: ['excluded-contacts'] as const,
    list: (filters: Filters = {}) => ['excluded-contacts', 'list', filters] as const,
  },
  apiKeys: {
    all: ['api-keys'] as const,
    list: () => ['api-keys', 'list'] as const,
  },
  documents: {
    all: ['documents'] as const,
    list: () => ['documents', 'list'] as const,
  },
} as const
