import { describe, expect, it } from 'vitest'
import {
  automationConfigSchemas,
  availabilityReplaceSchema,
  checkPlanLimit,
  checkPlanQuota,
  connectSchema,
  DEFAULT_AUTOMATIONS,
  escalationCreateSchema,
  getPlan,
  integrationUpdateSchema,
  leadCreateSchema,
  leadListQuerySchema,
  mfaRequiredForRole,
  moneySchema,
  normalizePhone,
  PLAN_CATALOG,
  paginated,
  propertyCreateSchema,
  propertyListQuerySchema,
  propertyUpdateSchema,
  REALTIME_EVENT_TYPES,
  realtimeEventSchema,
  registerTenantSchema,
  roleHasPermission,
  slugify,
  tenantChannel,
  tenantSettingsSchema,
  tenantUpdateSchema,
} from '../src/index'

describe('teléfonos (E.164, Colombia por defecto)', () => {
  it.each([
    ['300 123 4567', '+573001234567'],
    ['(300) 123-4567', '+573001234567'],
    ['573001234567', '+573001234567'],
    ['+57 300 123 4567', '+573001234567'],
    ['0057 3001234567', '+573001234567'],
    ['6041234567', '+576041234567'],
    ['+1 (415) 555-2671', '+14155552671'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected)
  })

  it.each(['abc', '123', '+0123456789', ''])('rechaza %s', (raw) => {
    expect(normalizePhone(raw)).toBeNull()
  })
})

describe('dinero', () => {
  it('acepta texto numérico y máximo 2 decimales', () => {
    expect(moneySchema.parse('1500000')).toBe(1_500_000)
    expect(moneySchema.parse(10.25)).toBe(10.25)
    expect(moneySchema.safeParse(1.005).success).toBe(false)
    expect(moneySchema.safeParse(-1).success).toBe(false)
  })
})

describe('propiedades', () => {
  const valid = {
    title: 'Apartamento en El Poblado',
    propertyType: 'apartment',
    operationType: 'sale',
    price: 450_000_000,
    city: 'Medellín',
    state: 'Antioquia',
  }

  it('aplica valores por defecto de Colombia', () => {
    const p = propertyCreateSchema.parse(valid)
    expect(p.currency).toBe('COP')
    expect(p.country).toBe('Colombia')
    expect(p.status).toBe('active')
    expect(p.images).toEqual([])
  })

  it('valida título, estrato y baños', () => {
    expect(propertyCreateSchema.safeParse({ ...valid, title: 'Casa' }).success).toBe(false)
    expect(propertyCreateSchema.safeParse({ ...valid, stratum: 7 }).success).toBe(false)
    expect(propertyCreateSchema.safeParse({ ...valid, bathrooms: 1.3 }).success).toBe(false)
    expect(propertyCreateSchema.parse({ ...valid, stratum: '' }).stratum).toBeNull()
  })

  it('update parcial sin defaults y rechaza vacío', () => {
    expect(propertyUpdateSchema.parse({ price: 1 })).toEqual({ price: 1 })
    expect(propertyUpdateSchema.safeParse({}).success).toBe(false)
  })

  it('query de lista con coerción y orden por defecto', () => {
    const q = propertyListQuerySchema.parse({ page: '2', priceMin: '100', isFeatured: 'true' })
    expect(q).toMatchObject({
      page: 2,
      pageSize: 20,
      priceMin: 100,
      isFeatured: true,
      sort: 'createdAt',
      order: 'desc',
    })
    expect(propertyListQuerySchema.safeParse({ pageSize: '500' }).success).toBe(false)
  })
})

describe('auth y tenant', () => {
  it('registro exige la política de contraseñas (ASVS: ≥ 12, sin composición) y normaliza el correo', () => {
    const r = registerTenantSchema.parse({
      tenantName: 'Mi Inmobiliaria',
      fullName: 'Ana Pérez',
      email: ' ANA@Correo.CO ',
      password: 'Rio-Cauca-Amanecer-77',
    })
    expect(r.email).toBe('ana@correo.co')
    // Corta (< 12) se rechaza; una frase larga sin mayúsculas ni números es válida.
    expect(registerTenantSchema.safeParse({ ...r, password: 'Segura123' }).success).toBe(false)
    expect(
      registerTenantSchema.safeParse({ ...r, password: 'mi casa queda cerca al río' }).success,
    ).toBe(true)
  })

  it('slugify quita tildes y caracteres especiales', () => {
    expect(slugify('Inmobiliaria Ñandú & Cía.')).toBe('inmobiliaria-nandu-cia')
    expect(slugify('AB')).toMatch(/^inmobiliaria-/)
  })

  it('settings con defaults (zona horaria Bogotá) y update parcial', () => {
    const s = tenantSettingsSchema.parse({})
    expect(s.timezone).toBe('America/Bogota')
    expect(s.working_hours.days).toEqual([1, 2, 3, 4, 5, 6])
    expect(tenantSettingsSchema.safeParse({ timezone: 'Marte/Base' }).success).toBe(false)
    expect(tenantUpdateSchema.safeParse({ settings: { bot_enabled: false } }).success).toBe(true)
    expect(tenantUpdateSchema.safeParse({}).success).toBe(false)
  })

  it('matriz de permisos', () => {
    expect(roleHasPermission('admin', 'team:manage')).toBe(true)
    expect(roleHasPermission('agent', 'properties:write')).toBe(true)
    expect(roleHasPermission('agent', 'team:manage')).toBe(false)
    expect(roleHasPermission('read_only', 'properties:write')).toBe(false)
    expect(roleHasPermission('read_only', 'dashboard:chat')).toBe(true)
  })
})

describe('leads, escalaciones, disponibilidad', () => {
  it('lead normaliza teléfono y acepta filtros múltiples', () => {
    // sin la declaración de autorización del titular no se crea.
    expect(leadCreateSchema.safeParse({ phone: '3001234567' }).success).toBe(false)
    expect(leadCreateSchema.parse({ phone: '3001234567', dataAuthorization: true }).phone).toBe(
      '+573001234567',
    )
    expect(leadListQuerySchema.parse({ status: 'new,won' }).status).toEqual(['new', 'won'])
  })

  it('escalación requiere inmueble o lead', () => {
    expect(escalationCreateSchema.safeParse({ reason: 'Fuga de agua en cocina' }).success).toBe(
      false,
    )
  })

  it('disponibilidad rechaza franjas cruzadas', () => {
    const slot = (d: number, s: string, e: string) => ({ dayOfWeek: d, startTime: s, endTime: e })
    expect(
      availabilityReplaceSchema.safeParse({
        slots: [slot(1, '09:00', '11:00'), slot(1, '10:00', '12:00')],
      }).success,
    ).toBe(false)
    expect(
      availabilityReplaceSchema.safeParse({
        slots: [slot(1, '09:00', '10:00'), slot(1, '10:00', '11:00')],
      }).success,
    ).toBe(true)
  })
})

describe('facturación', () => {
  it('catálogo con un único plan esencial', () => {
    expect(PLAN_CATALOG.map((p) => p.id)).toEqual(['esencial'])
    expect(getPlan('esencial').limits).toEqual({
      properties: null,
      users: 3,
      leadsPerMonth: 300,
      storageBytes: 50 * 1024 ** 3,
      aiRequestsPerDay: 300,
    })
    expect(getPlan('premium').id).toBe('esencial')
  })

  it('límite de usuarios con mensaje N/M', () => {
    expect(checkPlanLimit('esencial', 'users', 2).allowed).toBe(true)
    const r = checkPlanLimit('esencial', 'users', 3)
    expect(r.allowed).toBe(false)
    expect(r.message).toContain('(3/3)')
    expect(checkPlanLimit('esencial', 'properties', 10_000).allowed).toBe(true)
  })

  it('cuota de almacenamiento por lo que se AÑADE (bloquea si no cabe)', () => {
    const limit = 50 * 1024 ** 3
    expect(checkPlanQuota('esencial', 'storageBytes', limit - 10, 10).allowed).toBe(true)
    const r = checkPlanQuota('esencial', 'storageBytes', limit - 10, 11)
    expect(r.allowed).toBe(false)
    expect(r.message).toContain('Sin espacio en tu plan')
    expect(r.message).toContain('50 GB')
  })
})

describe('automatizaciones, WhatsApp e integraciones', () => {
  it('defaults válidos contra su esquema', () => {
    for (const [type, def] of Object.entries(DEFAULT_AUTOMATIONS)) {
      const schema = automationConfigSchemas[type as keyof typeof automationConfigSchemas]
      expect(schema.safeParse(def.config).success).toBe(true)
    }
    expect(
      automationConfigSchemas.followup.safeParse({ first_hours: 72, second_hours: 24 }).success,
    ).toBe(false)
  })

  it('connect discrimina por proveedor', () => {
    expect(connectSchema.safeParse({ provider: 'evolution' }).success).toBe(true)
    expect(connectSchema.safeParse({ provider: 'twilio', accountSid: 'x' }).success).toBe(false)
  })

  it('secretos parciales y null para borrar', () => {
    const s = integrationUpdateSchema('email').parse({ secrets: { pass: null } })
    expect(s.secrets).toEqual({ pass: null })
  })
})

describe('tiempo real y paginación', () => {
  it('valida eventos y canal por tenant', () => {
    const ev = {
      id: '0b6f8f2e-2a35-4c8e-9a51-1f4f5a3c2d10',
      type: 'property.updated',
      tenantId: '0b6f8f2e-2a35-4c8e-9a51-1f4f5a3c2d11',
      at: new Date().toISOString(),
      data: { id: '0b6f8f2e-2a35-4c8e-9a51-1f4f5a3c2d12', action: 'updated' },
    }
    expect(realtimeEventSchema.parse(ev).type).toBe('property.updated')
    expect(REALTIME_EVENT_TYPES).toContain('escalation.created')
    expect(tenantChannel(ev.tenantId)).toBe('tenant_0b6f8f2e2a354c8e9a511f4f5a3c2d11')
  })

  it('arma la respuesta paginada', () => {
    expect(paginated([1, 2], 45, { page: 2, pageSize: 20 })).toEqual({
      items: [1, 2],
      total: 45,
      page: 2,
      pageSize: 20,
      totalPages: 3,
    })
  })
})

describe('2FA obligatoria por inmobiliaria', () => {
  it('combina la política de la inmobiliaria con el mínimo de la plataforma', () => {
    expect(tenantSettingsSchema.parse({}).mfa_required_for).toBe('none')
    expect(mfaRequiredForRole('admin', 'none', 'none')).toBe(false)
    expect(mfaRequiredForRole('admin', 'none', 'admins')).toBe(true)
    expect(mfaRequiredForRole('agent', 'none', 'admins')).toBe(false)
    expect(mfaRequiredForRole('admin', 'admins', 'none')).toBe(true)
    expect(mfaRequiredForRole('agent', 'admins', 'none')).toBe(false)
    expect(mfaRequiredForRole('agent', 'all', 'none')).toBe(true)
    expect(mfaRequiredForRole('read_only', 'all', 'admins')).toBe(true)
    expect(mfaRequiredForRole(null, 'all', 'admins')).toBe(false)
    expect(tenantUpdateSchema.safeParse({ settings: { mfa_required_for: 'nadie' } }).success).toBe(
      false,
    )
  })
})
