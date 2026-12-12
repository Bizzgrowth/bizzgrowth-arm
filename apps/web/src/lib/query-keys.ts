type Filters = Record<string, unknown>

/** Claves estándar de un dominio: `all` invalida todo, `list(f)` y `detail(id)` son específicas. */
function domainKeys<const D extends string>(domain: D) {
  const all = [domain] as const
  return {
    all,
    lists: () => [...all, 'list'] as const,
    list: (filters: Filters = {}) => [...all, 'list', filters] as const,
    details: () => [...all, 'detail'] as const,
    detail: (id: string) => [...all, 'detail', id] as const,
  }
}

/**
 * Fábrica central de claves de TanStack Query. Nunca escribas claves a mano en los features:
 * `useQuery({ queryKey: queryKeys.properties.detail(id), ... })`.
 */
export const queryKeys = {
  session: ['session'] as const,
  /** Configuración pública de autenticación (`GET /auth/config`). */
  authConfig: ['auth-config'] as const,
  /** Seguridad de la propia cuenta (`/auth/security/*`). */
  accountSecurity: {
    all: ['account-security'] as const,
    overview: () => ['account-security', 'overview'] as const,
    sessions: () => ['account-security', 'sessions'] as const,
    events: () => ['account-security', 'events'] as const,
  },
  health: ['health'] as const,
  properties: domainKeys('properties'),
  leads: {
    ...domainKeys('leads'),
    conversation: (leadId: string) => ['leads', 'detail', leadId, 'conversation'] as const,
  },
  escalations: domainKeys('escalations'),
  appointments: domainKeys('appointments'),
  owners: domainKeys('owners'),
  /** Agenda configurable (horarios de visita, fechas especiales, vista combinada). */
  agenda: domainKeys('agenda'),
  users: domainKeys('users'),
  tenant: {
    all: ['tenant'] as const,
    settings: () => ['tenant', 'settings'] as const,
  },
  billing: {
    all: ['billing'] as const,
    subscription: () => ['billing', 'subscription'] as const,
  },
  dashboard: {
    all: ['dashboard'] as const,
    stats: (range: Filters = {}) => ['dashboard', 'stats', range] as const,
    reports: (period: string) => ['dashboard', 'reports', period] as const,
  },
  /** Asistente IA flotante: historial propio del chat de datos, fuera de `dashboard`. */
  assistant: {
    all: ['assistant'] as const,
    history: () => ['assistant', 'chat-history'] as const,
  },
  /** Módulo Asistente (`/asistente`, solo admin): borrador, versiones y consumo. */
  assistantConfig: {
    all: ['assistant-config'] as const,
    state: () => ['assistant-config', 'state'] as const,
    versions: (page: number) => ['assistant-config', 'versions', page] as const,
    version: (id: string, against?: string) =>
      ['assistant-config', 'version', id, against ?? ''] as const,
    usage: (months: number) => ['assistant-config', 'usage', months] as const,
    voice: () => ['assistant-config', 'voice'] as const,
    voiceCatalog: () => ['assistant-config', 'voice', 'catalog'] as const,
    /** Mensajes con opciones (menús) de la inmobiliaria. */
    menus: () => ['assistant-config', 'menus'] as const,
  },
  monitor: domainKeys('monitor'),
  /** Consola de plataforma (`/platform/*`). */
  platform: {
    all: ['platform'] as const,
    me: () => ['platform', 'me'] as const,
    overview: () => ['platform', 'overview'] as const,
    requests: domainKeys('platform-requests'),
    tenants: domainKeys('platform-tenants'),
    audit: (filters: Filters = {}) => ['platform', 'audit', filters] as const,
    /** Proveedores de IA de la plataforma. */
    ai: {
      providers: () => ['platform', 'ai', 'providers'] as const,
      models: (provider: string) => ['platform', 'ai', 'models', provider] as const,
      balance: (provider: string) => ['platform', 'ai', 'balance', provider] as const,
      routing: () => ['platform', 'ai', 'routing'] as const,
      fxRate: () => ['platform', 'ai', 'fx-rate'] as const,
      imageRouting: () => ['platform', 'ai', 'image-routing'] as const,
      spendAll: () => ['platform', 'ai', 'spend'] as const,
      spend: (filters: Filters = {}) => ['platform', 'ai', 'spend', filters] as const,
    },
  },
  geo: {
    all: ['geo'] as const,
    search: (q: string, bias: Filters = {}) => ['geo', 'search', q, bias] as const,
    reverse: (lat: number, lng: number) => ['geo', 'reverse', lat, lng] as const,
    area: (city: string, state: string) => ['geo', 'area', city, state] as const,
    nearby: (lat: number, lng: number, radius: number) =>
      ['geo', 'nearby', lat, lng, radius] as const,
    publicNearby: (slug: string, id: string) => ['geo', 'public-nearby', slug, id] as const,
  },
  publicCatalog: {
    all: ['public'] as const,
    tenant: (slug: string) => ['public', slug] as const,
    properties: (slug: string, filters: Filters = {}) =>
      ['public', slug, 'properties', filters] as const,
    property: (slug: string, id: string) => ['public', slug, 'property', id] as const,
  },
  /** Portal multi-inmobiliaria. `tenant` fija la inmobiliaria (`/p/:slug`). */
  publicPortal: {
    properties: (filters: Filters = {}) => ['public', 'portal', 'properties', filters] as const,
    highlights: (tenant?: string) => ['public', 'portal', 'highlights', tenant ?? ''] as const,
  },
} as const
