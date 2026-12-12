import type { Permission } from '@inmobiliaria/contracts'

/**
 * Pestañas de `/empleado-ia` (sin dependencias: lo importa `validateSearch`, que va en el
 * arranque). Absorbe Conocimiento (antes Configuración › Documentos) y Automatizaciones.
 */
export type AssistantTab =
  | 'flow'
  | 'test'
  | 'versions'
  | 'usage'
  | 'voice'
  | 'messages'
  | 'knowledge'
  | 'automations'
export const ASSISTANT_TABS: readonly AssistantTab[] = [
  'flow',
  'test',
  'versions',
  'usage',
  'voice',
  'messages',
  'knowledge',
  'automations',
]

/**
 * Permiso para VER cada pestaña (matriz de contracts, la misma que la API). El flujo, las pruebas,
 * las versiones y el consumo son de `assistant:configure` (admin); el asesor solo ve Conocimiento
 * (`documents:read`, como antes en Configuración).
 */
export const ASSISTANT_TAB_VIEW: Record<AssistantTab, Permission> = {
  flow: 'assistant:configure',
  test: 'assistant:configure',
  versions: 'assistant:configure',
  usage: 'assistant:configure',
  voice: 'assistant:configure',
  // Menús de opciones (botones/lista por la API oficial, numerado por QR).
  messages: 'assistant:configure',
  knowledge: 'documents:read',
  automations: 'automations:read',
}

/** Permisos que dan acceso al módulo (al menos una pestaña visible). */
export const ASSISTANT_ACCESS: readonly Permission[] = [
  ...new Set(Object.values(ASSISTANT_TAB_VIEW)),
]

/** `?tab=versions` abre la pestaña. Validador mínimo sin Zod (la ruta va en el árbol inicial). */
export function validateAssistantSearch(search: Record<string, unknown>): { tab?: AssistantTab } {
  return {
    tab:
      ASSISTANT_TABS.includes(search.tab as AssistantTab) && search.tab !== 'flow'
        ? (search.tab as AssistantTab)
        : undefined,
  }
}
