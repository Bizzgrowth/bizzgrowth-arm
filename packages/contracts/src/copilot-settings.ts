import type { Permission } from './permissions'

/*
 * CONFIGURACIÓN POR WHATSAPP (regla C9, COPILOTO.md §4.3). Las pantallas de uso frecuente que
 * el copiloto puede consultar (`show_settings`) y cambiar con propuesta + SÍ:
 *   - `update_settings`  → las del NEGOCIO, mismo servicio y permiso que el panel
 *                          (Configuración › General / Notificaciones / Agenda: `settings:manage`);
 *   - `update_assistant` → las del EMPLEADO IA (`assistant:configure`): el copiloto propone y, al
 *                          confirmar, PUBLICA una versión nueva (queda en el historial de versiones,
 *                          «Desde WhatsApp por <persona>»); los menús se aplican al momento, como en
 *                          el panel.
 * Lo que no tiene sentido por chat (claves de proveedores, API keys, facturación, borrar datos,
 * usuarios y conexiones) queda fuera: el copiloto lo dice y da el enlace del panel.
 */

export const COPILOT_SETTINGS_AREAS = [
  // Negocio (`update_settings`).
  'employee',
  'business_hours',
  'special_date',
  'confirm_emojis',
  'alerts',
  'staff_texts',
  // Empleado IA (`update_assistant`).
  'after_hours',
  'scheduling',
  'listen_window',
  'tone',
  'escalation',
  'spam',
  'welcome',
  'menus',
] as const
export type CopilotSettingsArea = (typeof COPILOT_SETTINGS_AREAS)[number]

export const COPILOT_SETTINGS_AREA_LABELS: Record<CopilotSettingsArea, string> = {
  employee: 'Empleado IA encendido / apagado',
  business_hours: 'Horario de atención del equipo',
  special_date: 'Fechas especiales de la agenda (cerrar un día o abrir uno extra)',
  confirm_emojis: 'Emojis para confirmar al copiloto',
  alerts: 'Avisos al equipo (a quién llega qué)',
  staff_texts: 'Textos de los avisos internos de citas',
  after_hours: 'Qué hace el Empleado IA fuera del horario',
  scheduling: 'Agenda de visitas (duración, anticipación, horizonte…)',
  listen_window: 'Ventana de escucha antes de responder',
  tone: 'Tono y estilo',
  escalation: 'Cuándo escala a una persona',
  spam: 'Detector de spam',
  welcome: 'Bienvenida (nombre y saludo)',
  menus: 'Menús de opciones',
}

/** Áreas del Empleado IA (`update_assistant`); el resto es del negocio (`update_settings`). */
export const COPILOT_ASSISTANT_AREAS: readonly CopilotSettingsArea[] = [
  'after_hours',
  'scheduling',
  'listen_window',
  'tone',
  'escalation',
  'spam',
  'welcome',
  'menus',
]

export const isCopilotSettingsArea = (k: string): k is CopilotSettingsArea =>
  (COPILOT_SETTINGS_AREAS as readonly string[]).includes(k)

/**
 * Permiso del panel de cada pantalla (paridad exacta, `route-policies.ts`): General, Agenda y
 * Notificaciones = `settings:manage` (PATCH /v1/tenant, PUT special-dates, ai-alerts, copilot/confirm);
 * Empleado IA y sus menús = `assistant:configure` (/v1/assistant/*).
 */
export const COPILOT_SETTINGS_PERMISSIONS: Record<CopilotSettingsArea, Permission> = {
  employee: 'settings:manage',
  business_hours: 'settings:manage',
  special_date: 'settings:manage',
  confirm_emojis: 'settings:manage',
  alerts: 'settings:manage',
  staff_texts: 'settings:manage',
  after_hours: 'assistant:configure',
  scheduling: 'assistant:configure',
  listen_window: 'assistant:configure',
  tone: 'assistant:configure',
  escalation: 'assistant:configure',
  spam: 'assistant:configure',
  welcome: 'assistant:configure',
  menus: 'assistant:configure',
}

/**
 * Permiso para VER cada pantalla (como sus GET del panel): la configuración general la ve todo el
 * equipo (`settings:read`, GET /v1/tenant), las fechas especiales quien ve la agenda
 * (`appointments:read`); Notificaciones y el Empleado IA, solo quien los administra.
 */
export const COPILOT_SETTINGS_READ_PERMISSIONS: Record<CopilotSettingsArea, Permission> = {
  employee: 'settings:read',
  business_hours: 'settings:read',
  special_date: 'appointments:read',
  confirm_emojis: 'settings:manage',
  alerts: 'settings:manage',
  staff_texts: 'settings:read',
  after_hours: 'assistant:configure',
  scheduling: 'assistant:configure',
  listen_window: 'assistant:configure',
  tone: 'assistant:configure',
  escalation: 'assistant:configure',
  spam: 'assistant:configure',
  welcome: 'assistant:configure',
  menus: 'assistant:configure',
}

/** Lo que nunca se cambia por chat (se responde con el enlace del panel). */
export const COPILOT_SETTINGS_PANEL_ONLY =
  'claves de proveedores de IA, API keys, conexiones de WhatsApp, facturación, usuarios y borrar datos'
