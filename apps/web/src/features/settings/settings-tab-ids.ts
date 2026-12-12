import type { Permission } from '@inmobiliaria/contracts'

/**
 * Pestañas de Configuración (`/settings?tab=…`). Sin Zod ni componentes: lo importa
 * `validateSearch` de la ruta, que va en el bundle inicial.
 *
 * Configuración es SOLO lo que afecta a toda la inmobiliaria. Lo que es solo tuyo vive en
 * Mi cuenta (`/mi-cuenta`); los canales, integraciones, proveedor de IA y API keys, en Conectores
 * (`/conectores`); lo del Empleado IA (conocimiento, automatizaciones), en su módulo; la agenda
 * de visitas, en Citas (`/appointments/agenda`). Sin alias de las pestañas que se fueron.
 */
export const SETTINGS_TABS = [
  'general',
  'team',
  'notifications',
  // Bandeja (respuestas rápidas, etiquetas, límites contra spam, chats eliminados).
  'inbox',
  'privacy',
  'billing',
] as const

export type SettingsTab = (typeof SETTINGS_TABS)[number]

/** Alias aceptados en `?tab=` (nombres en español de las pestañas que siguen aquí) → id. */
export const SETTINGS_TAB_ALIASES: Readonly<Record<string, SettingsTab>> = {
  inmobiliaria: 'general',
  empresa: 'general',
  equipo: 'team',
  usuarios: 'team',
  roles: 'team',
  notificaciones: 'notifications',
  avisos: 'notifications',
  bandeja: 'inbox',
  'respuestas-rapidas': 'inbox',
  etiquetas: 'inbox',
  privacidad: 'privacy',
  facturacion: 'billing',
  facturación: 'billing',
}

export const isSettingsTab = (v: unknown): v is SettingsTab =>
  SETTINGS_TABS.includes(v as SettingsTab)

/** Id canónico para un valor de `?tab=` (id o alias, sin distinguir mayúsculas) o `null`. */
export function resolveSettingsTab(value: unknown): SettingsTab | null {
  if (typeof value !== 'string') return null
  const v = value.trim().toLowerCase()
  if (isSettingsTab(v)) return v
  return SETTINGS_TAB_ALIASES[v] ?? null
}

/** `?tab=team` abre directamente la pestaña; alias → id; desconocido → "general". */
export function parseSettingsSearch(search: Record<string, unknown>): { tab: SettingsTab } {
  return { tab: resolveSettingsTab(search.tab) ?? 'general' }
}

/**
 * Permiso para VER cada pestaña (fuente única; `settings-nav.ts` lo usa en sus metadatos con
 * iconos). Aquí, sin iconos ni componentes, para que la ruta y el menú lateral (bundle inicial) no
 * arrastren los iconos de las pestañas.
 */
export const SETTINGS_TAB_VIEW: Record<SettingsTab, Permission> = {
  general: 'settings:read',
  team: 'settings:read',
  notifications: 'settings:manage',
  inbox: 'settings:read',
  privacy: 'excluded_contacts:read',
  billing: 'billing:read',
}

/** Permisos que dan acceso a Configuración (al menos una sección visible). */
export const SETTINGS_ACCESS: readonly Permission[] = [...new Set(Object.values(SETTINGS_TAB_VIEW))]
