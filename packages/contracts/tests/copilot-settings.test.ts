import { describe, expect, it } from 'vitest'
import {
  API_ROUTE_POLICIES,
  COPILOT_ACTION_KIND_LABELS,
  COPILOT_ACTION_KINDS,
  COPILOT_ASSISTANT_AREAS,
  COPILOT_QUERY_KINDS,
  COPILOT_SETTINGS_AREA_LABELS,
  COPILOT_SETTINGS_AREAS,
  COPILOT_SETTINGS_PERMISSIONS,
  COPILOT_SETTINGS_READ_PERMISSIONS,
  isCopilotSettingsArea,
  roleHasPermission,
} from '../src'

/*
 * Configuración por WhatsApp: PARIDAD EXACTA con el permiso de la pantalla del panel que
 * cambia cada área (la ruta que usa ese servicio en `API_ROUTE_POLICIES`).
 */

const SCREEN: Record<string, string> = {
  employee: 'PATCH /v1/tenant',
  business_hours: 'PATCH /v1/tenant',
  staff_texts: 'PATCH /v1/tenant',
  special_date: 'PUT /v1/agenda/special-dates/:date',
  confirm_emojis: 'PUT /v1/tenant/copilot/confirm',
  alerts: 'PATCH /v1/tenant/ai-alerts/targets/:id',
  after_hours: 'POST /v1/assistant/publish',
  scheduling: 'POST /v1/assistant/publish',
  listen_window: 'POST /v1/assistant/publish',
  tone: 'POST /v1/assistant/publish',
  escalation: 'POST /v1/assistant/publish',
  spam: 'POST /v1/assistant/publish',
  welcome: 'POST /v1/assistant/publish',
  menus: 'PUT /v1/assistant/menus',
}

const READ_SCREEN: Record<string, string> = {
  employee: 'GET /v1/tenant',
  business_hours: 'GET /v1/tenant',
  staff_texts: 'GET /v1/tenant',
  special_date: 'GET /v1/agenda/special-dates',
  confirm_emojis: 'GET /v1/tenant/copilot/confirm',
  alerts: 'GET /v1/tenant/ai-alerts',
  menus: 'GET /v1/assistant/menus',
}

describe('configuración por WhatsApp', () => {
  it('cada área exige el MISMO permiso que la ruta del panel que la cambia', () => {
    for (const area of COPILOT_SETTINGS_AREAS) {
      const route = SCREEN[area] as string
      expect(API_ROUTE_POLICIES[route], route).toBeDefined()
      expect(COPILOT_SETTINGS_PERMISSIONS[area], area).toBe(API_ROUTE_POLICIES[route])
    }
  })

  it('ver un área exige lo mismo que su GET del panel (el Empleado IA, su configuración)', () => {
    for (const area of COPILOT_SETTINGS_AREAS) {
      const route = READ_SCREEN[area] ?? 'GET /v1/assistant'
      expect(COPILOT_SETTINGS_READ_PERMISSIONS[area], area).toBe(API_ROUTE_POLICIES[route])
    }
  })

  it('hoy solo el administrador cambia la configuración; el asesor y solo lectura, no', () => {
    for (const area of COPILOT_SETTINGS_AREAS) {
      const p = COPILOT_SETTINGS_PERMISSIONS[area]
      expect(roleHasPermission('admin', p)).toBe(true)
      expect(roleHasPermission('agent', p)).toBe(false)
      expect(roleHasPermission('read_only', p)).toBe(false)
    }
  })

  it('las áreas del Empleado IA son las de `assistant:configure`; todas con etiqueta', () => {
    for (const area of COPILOT_SETTINGS_AREAS) {
      expect(COPILOT_SETTINGS_AREA_LABELS[area]).toBeTruthy()
      expect(COPILOT_ASSISTANT_AREAS.includes(area)).toBe(
        COPILOT_SETTINGS_PERMISSIONS[area] === 'assistant:configure',
      )
    }
    expect(isCopilotSettingsArea('tone')).toBe(true)
    expect(isCopilotSettingsArea('api_keys')).toBe(false)
  })

  it('acciones y consultas nuevas registradas, con su nombre en la Bandeja', () => {
    for (const k of ['set_assistant_photos', 'update_settings', 'update_assistant'] as const) {
      expect(COPILOT_ACTION_KINDS).toContain(k)
      expect(COPILOT_ACTION_KIND_LABELS[k]).toBeTruthy()
    }
    expect(COPILOT_QUERY_KINDS).toEqual(
      expect.arrayContaining(['assistant_photos', 'show_settings']),
    )
  })
})
