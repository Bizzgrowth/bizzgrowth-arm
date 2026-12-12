import { describe, expect, it } from 'vitest'
import {
  API_ROUTE_POLICIES,
  confirmDeleteSchema,
  fieldRulesFor,
  inboxQuerySchema,
  metaNumberConnectSchema,
  numberListQuerySchema,
  numberUpdateSchema,
  PUBLIC_API_OPERATIONS,
  realtimeEventSchema,
  redactFields,
  roleHasPermission,
  TEST_CONTACTS_MAX,
} from '../src'

// contratos de las bandejas (números de WhatsApp) y de la bandeja de conversaciones.

describe('bandejas: esquemas', () => {
  it('borrar exige confirmación explícita (`confirm: true`)', () => {
    expect(confirmDeleteSchema.safeParse({}).success).toBe(false)
    expect(confirmDeleteSchema.safeParse({ confirm: 'true' }).success).toBe(false)
    expect(confirmDeleteSchema.safeParse({ confirm: true }).success).toBe(true)
  })

  it('modo prueba: hasta 10 celulares en E.164 y algo que actualizar', () => {
    expect(numberUpdateSchema.safeParse({}).success).toBe(false)
    expect(numberUpdateSchema.safeParse({ testContacts: ['3001234567'] }).success).toBe(true)
    const many = Array.from(
      { length: TEST_CONTACTS_MAX + 1 },
      (_, i) => `+57300123${String(i).padStart(4, '0')}`,
    )
    expect(numberUpdateSchema.safeParse({ testContacts: many }).success).toBe(false)
    expect(numberUpdateSchema.safeParse({ isDefault: false }).success).toBe(false)
  })

  it('Meta: ids numéricos, PIN de 6 dígitos y "dejar activa" apagado por defecto', () => {
    const base = { accessToken: `EAAG${'x'.repeat(30)}`, wabaId: '123456', phoneNumberId: '654321' }
    expect(metaNumberConnectSchema.parse(base).makeActive).toBe(false)
    expect(metaNumberConnectSchema.safeParse({ ...base, pin: '12345' }).success).toBe(false)
    expect(metaNumberConnectSchema.safeParse({ ...base, wabaId: 'abc' }).success).toBe(false)
  })

  it('listado: vigentes por defecto, archivados con ?archived=true', () => {
    expect(numberListQuerySchema.parse({}).archived).toBe(false)
    expect(numberListQuerySchema.parse({ archived: 'true' }).archived).toBe(true)
  })

  it('evento whatsapp.number y bandeja abierta por defecto', () => {
    const ev = realtimeEventSchema.safeParse({
      id: '0b6f8f2e-2a35-4c8e-9a51-1f4f5a3c2d10',
      type: 'whatsapp.number',
      tenantId: '0b6f8f2e-2a35-4c8e-9a51-1f4f5a3c2d11',
      at: new Date().toISOString(),
      data: {
        numberId: '0b6f8f2e-2a35-4c8e-9a51-1f4f5a3c2d12',
        action: 'joined',
        activeRouteId: null,
        routeChoiceNeeded: true,
      },
    })
    expect(ev.success).toBe(true)
    expect(inboxQuerySchema.parse({})).toMatchObject({ status: 'all', limit: 30 })
  })
})

describe('bandejas: permisos y paridad', () => {
  const routes = Object.entries(API_ROUTE_POLICIES).filter(
    ([k]) =>
      k.includes('/v1/whatsapp/numbers') ||
      k.includes('/v1/whatsapp/meta') ||
      k.includes('/v1/whatsapp/overview'),
  )

  it('ver: todos los roles; conectar/desvincular/borrar/elegir: solo admin', () => {
    expect(routes.length).toBeGreaterThanOrEqual(16)
    for (const [key, permission] of routes) {
      const read = key.startsWith('GET ') && !key.includes('/routes/')
      expect(permission, key).toBe(read ? 'whatsapp:read' : 'whatsapp:manage')
    }
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      expect(roleHasPermission(role, 'whatsapp:read')).toBe(true)
    }
    expect(roleHasPermission('agent', 'whatsapp:manage')).toBe(false)
    expect(roleHasPermission('read_only', 'whatsapp:manage')).toBe(false)
  })

  it('API keys: nada de bandejas', () => {
    const ops = PUBLIC_API_OPERATIONS.map((o) => o.path)
    expect(ops.some((p) => p.includes('/whatsapp'))).toBe(false)
  })

  it('asesor y solo lectura no ven datos técnicos ni celulares de prueba', () => {
    const number = {
      id: 'n',
      testContacts: ['+573001112233'],
      lastError: 'Evolution API 500',
      routes: [{ id: 'r', externalId: 'inmo-x-1', lastError: 'x', status: 'connected' }],
    }
    for (const role of ['agent', 'read_only'] as const) {
      const rules = fieldRulesFor(role, 'whatsapp')
      expect(rules).not.toBeNull()
      const out = redactFields(number, rules ?? {})
      expect(out).toMatchObject({
        testContacts: [],
        lastError: null,
        routes: [{ externalId: null, lastError: null, status: 'connected' }],
      })
    }
    expect(fieldRulesFor('admin', 'whatsapp')).toBeNull()
  })
})
