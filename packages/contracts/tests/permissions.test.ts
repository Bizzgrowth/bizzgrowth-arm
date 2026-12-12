import { describe, expect, it } from 'vitest'
import { USER_ROLES } from '../src/enums'
import {
  apiKeyEffectiveRole,
  decideAccess,
  FIELD_POLICY,
  fieldRulesFor,
  isRedacted,
  maskEmail,
  maskPhone,
  PERMISSIONS,
  permissionResource,
  RESOURCE_VISIBILITY,
  RESOURCES,
  ROLE_PERMISSIONS,
  realtimeEventResource,
  redactContactRow,
  redactContactText,
  redactFields,
  roleCanSee,
} from '../src/permissions'
import {
  PUBLIC_API_OPERATIONS,
  publicApiOperationForRoute,
  publicApiRoutePattern,
} from '../src/public-api'
import { API_ROUTE_POLICIES, externalRouteGroup, routePermission } from '../src/route-policies'

describe('matriz de permisos', () => {
  it('cada recurso tiene un permiso de visibilidad que existe y es de ese recurso', () => {
    for (const r of RESOURCES) {
      const p = RESOURCE_VISIBILITY[r]
      expect(PERMISSIONS).toContain(p)
      expect(permissionResource(p)).toBe(r)
    }
  })

  it('todo permiso pertenece a un recurso conocido', () => {
    for (const p of PERMISSIONS) expect(RESOURCES).toContain(permissionResource(p))
  })

  it('quien tiene una acción de un recurso también lo ve (sin acciones "a ciegas")', () => {
    for (const role of USER_ROLES) {
      for (const p of ROLE_PERMISSIONS[role]) {
        expect(roleCanSee(role, permissionResource(p)), `${role} ${p}`).toBe(true)
      }
    }
  })

  it('admin ⊇ agent ⊇ read_only', () => {
    for (const p of ROLE_PERMISSIONS.read_only) expect(ROLE_PERMISSIONS.agent).toContain(p)
    for (const p of ROLE_PERMISSIONS.agent) expect(ROLE_PERMISSIONS.admin).toContain(p)
  })

  it('decisiones: 404 si no ve el recurso, 403 si lo ve sin la acción', () => {
    expect(decideAccess('read_only', 'billing:read')).toBe('hidden')
    expect(decideAccess('agent', 'api_keys:manage')).toBe('hidden')
    expect(decideAccess('read_only', 'properties:write')).toBe('forbidden')
    expect(decideAccess('agent', 'team:manage')).toBe('forbidden')
    expect(decideAccess('agent', 'properties:delete')).toBe('forbidden')
    expect(decideAccess('read_only', 'dashboard:chat')).toBe('allow')
    expect(decideAccess('admin', 'monitor:view')).toBe('allow')
  })

  it('API keys: nunca admin', () => {
    expect(apiKeyEffectiveRole(['read'])).toBe('read_only')
    expect(apiKeyEffectiveRole(['write'])).toBe('agent')
    expect(apiKeyEffectiveRole(['*'])).toBe('agent')
  })
})

describe('permiso de cada ruta', () => {
  it('toda clave tiene formato `MÉTODO /v1/...` y un permiso válido', () => {
    for (const [key, p] of Object.entries(API_ROUTE_POLICIES)) {
      expect(key).toMatch(/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \/v1\//)
      expect(PERMISSIONS).toContain(p)
    }
  })

  it('cada operación de la API pública tiene ruta declarada y su scope encaja con el permiso', () => {
    for (const op of PUBLIC_API_OPERATIONS) {
      const pattern = publicApiRoutePattern(op)
      const permission = routePermission(op.method, pattern)
      expect(permission, op.id).toBeDefined()
      if (!permission) continue
      expect(publicApiOperationForRoute(op.method, pattern)?.id).toBe(op.id)
      // read → lo puede hacer read_only; write → lo puede hacer agent (rol efectivo de la clave).
      const role = op.scope === 'read' ? 'read_only' : 'agent'
      expect(decideAccess(role, permission), `${op.id} ${permission}`).toBe('allow')
    }
  })

  it('las rutas externas se reconocen por grupo', () => {
    expect(externalRouteGroup('/health')?.access).toBe('public')
    expect(externalRouteGroup('/internal/bot/search-properties')?.access).toBe('bot')
    expect(externalRouteGroup('/webhooks/stripe')?.access).toBe('webhook')
    expect(externalRouteGroup('/v1/openapi.json')?.access).toBe('public')
    expect(externalRouteGroup('/v1/properties')).toBeNull()
  })
})

describe('redacción de campos', () => {
  it('read_only ve contactos enmascarados en cualquier nivel; agent completo', () => {
    const data = {
      items: [
        {
          name: 'Ana',
          phone: '+573001234567',
          email: 'ana@correo.co',
          contactPhones: [{ label: 'Casa', phone: '+5744444444' }],
          owner: { phone: '3001234567' },
        },
      ],
    }
    const rules = fieldRulesFor('read_only', 'owners')
    expect(rules).not.toBeNull()
    const out = redactFields(data, rules ?? {})
    expect(out.items[0]).toEqual({
      name: 'Ana',
      phone: '+57••••••67',
      email: 'a•••@•••',
      contactPhones: [],
      owner: { phone: '••••••67' },
    })
    expect(data.items[0]?.phone).toBe('+573001234567')
    expect(fieldRulesFor('agent', 'owners')).toBeNull()
    expect(fieldRulesFor('admin', 'whatsapp')).toBeNull()
    expect(fieldRulesFor('agent', 'whatsapp')).toEqual(FIELD_POLICY.whatsapp?.agent)
  })

  it('el asesor no ve el motivo del fallo al renovar el token de Instagram', () => {
    const channel = {
      id: 'c1',
      lastError: 'credencial inválida',
      token: { expiresAt: null, refreshedAt: null, refreshError: 'OAuthException 190' },
    }
    const agent = redactFields(channel, fieldRulesFor('agent', 'whatsapp') ?? {})
    expect(agent.token).toEqual({ expiresAt: null, refreshedAt: null, refreshError: null })
    expect(agent.lastError).toBeNull()
    expect(fieldRulesFor('admin', 'whatsapp')).toBeNull()
  })

  it('isRedacted detecta los valores enmascarados', () => {
    expect(isRedacted(maskPhone('+573001234567'))).toBe(true)
    expect(isRedacted(maskEmail('x@y.co'))).toBe(true)
    expect(isRedacted('+573001234567')).toBe(false)
    expect(isRedacted(null)).toBe(false)
  })

  it('texto libre y filas de consultas (chat IA)', () => {
    expect(redactContactText('Llama a +57 300 123 4567 o a ana@correo.co')).toBe(
      'Llama a +57••••••67 o a a•••@•••',
    )
    // Fechas, precios con puntos e ids no se tocan.
    expect(redactContactText('El 2026-11-07 por $ 450.000.000')).toBe(
      'El 2026-11-07 por $ 450.000.000',
    )
    expect(
      redactContactRow({ telefono: '3001234567', total: 3, nota: 'escribe a b@c.co' }),
    ).toEqual({ telefono: '••••••67', total: 3, nota: 'escribe a b•••@•••' })
  })

  it('eventos en tiempo real → recurso', () => {
    expect(realtimeEventResource('lead.created')).toBe('leads')
    expect(realtimeEventResource('message.created')).toBe('conversations')
    expect(realtimeEventResource('whatsapp.status')).toBe('whatsapp')
    expect(realtimeEventResource('desconocido')).toBeNull()
  })
})
