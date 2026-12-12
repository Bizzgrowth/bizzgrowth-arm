import { describe, expect, it } from 'vitest'
import {
  decideAccess,
  fieldRulesFor,
  realtimeEventResource,
  redactFields,
  roleCanSee,
} from '../../src/permissions'
import { API_ROUTE_POLICIES } from '../../src/route-policies'

describe('permiso assistant:configure', () => {
  it('solo el administrador ve el módulo: asesor y solo lectura → 404 (oculto)', () => {
    expect(decideAccess('admin', 'assistant:configure')).toBe('allow')
    expect(decideAccess('agent', 'assistant:configure')).toBe('hidden')
    expect(decideAccess('read_only', 'assistant:configure')).toBe('hidden')
    expect(roleCanSee('agent', 'assistant')).toBe(false)
  })

  it('todas las rutas del módulo y generar instrucciones piden assistant:configure', () => {
    const routes = Object.entries(API_ROUTE_POLICIES).filter(([k]) => k.includes(' /v1/assistant'))
    expect(routes.map(([k]) => k).sort()).toEqual(
      [
        'GET /v1/assistant',
        'PUT /v1/assistant/draft',
        'PATCH /v1/assistant/draft/nodes/:node',
        'POST /v1/assistant/draft/discard',
        'POST /v1/assistant/publish',
        'GET /v1/assistant/versions',
        'GET /v1/assistant/versions/:id',
        'POST /v1/assistant/versions/:id/restore',
        'POST /v1/assistant/test-chat',
        'POST /v1/assistant/test-chat/reset',
        'POST /v1/assistant/knowledge/search-test',
        'GET /v1/assistant/usage',
        'GET /v1/assistant/voice',
        'PUT /v1/assistant/voice',
        'GET /v1/assistant/voice/catalog',
        // mensajes con opciones (menús).
        'GET /v1/assistant/menus',
        'PUT /v1/assistant/menus',
      ].sort(),
    )
    for (const [, p] of routes) expect(p).toBe('assistant:configure')
    expect(API_ROUTE_POLICIES['POST /v1/tenant/bot-prompt/generate']).toBe('assistant:configure')
  })

  it('el evento assistant.* solo llega a quien ve el módulo', () => {
    expect(realtimeEventResource('assistant.published')).toBe('assistant')
  })

  it('GET /v1/tenant: el asesor no recibe las instrucciones del asistente; el admin sí', () => {
    const tenant = {
      name: 'Andina',
      botPrompt: 'Instrucciones secretas',
      settings: { bot_enabled: true },
    }
    const agent = fieldRulesFor('agent', 'settings')
    expect(redactFields(tenant, agent ?? {})).toEqual({ ...tenant, botPrompt: null })
    expect(fieldRulesFor('admin', 'settings')).toBeNull()
  })
})
