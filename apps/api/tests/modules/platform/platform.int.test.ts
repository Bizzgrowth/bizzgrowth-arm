import { createHmac, randomUUID } from 'node:crypto'
import {
  type ApiKeyCreated,
  type AuthSession,
  type Paginated,
  type PartnerRequestApproveResult,
  type PartnerRequestDetail,
  type PartnerRequestSummary,
  PLATFORM_ROUTE_POLICIES,
  type PlatformAuditEntry,
  type PlatformInvitation,
  type PlatformMe,
  type PlatformOverview,
  type PlatformTenantDetail,
  type PlatformTenantSummary,
  type PortalPropertyPage,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import { GENERIC_NOT_FOUND } from '../../../src/middleware/error-handler'
import {
  grantPlatformAdmin,
  listPlatformAdmins,
  revokePlatformAdmin,
} from '../../../src/modules/platform/admins'
import { urls } from '../../support/db/helpers'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  PASSWORD,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'
import { addMember, MEMBER_PASSWORD } from '../users/team.test-helper'

/*
 * Consola de plataforma: rol de superadministrador SEPARADO de los roles de inmobiliaria.
 *  - Matriz: cada ruta de /platform (generada desde app.routes) × actor: anónimo, admin/agent/
 *    read_only de una inmobiliaria, API key → 404 genérico (idéntico a ruta inexistente);
 *    superadministrador sin 2FA → 403 MFA_SETUP_REQUIRED; con 2FA → permitido.
 *  - El rol solo se concede con el rol dueño (CLI): app_admin (la API) no puede escribirlo.
 *  - Flujo: solicitud → contactada (+ notas) → "aprobar y crear" → tenant + invitación (el
 *    administrador crea SU contraseña) → aprobada; todo auditado.
 *  - Suspender: aviso en la sesión del panel y sus propiedades fuera del portal; reactivar.
 */

let t: IntApp
let owner: ReturnType<typeof createSqlClient>
let tenantA: Awaited<ReturnType<typeof registerTenant>>
const actors: Record<'admin' | 'agent' | 'read_only' | 'anonymous', Client> = {} as never
let apiKey = ''
let platform: Client
let platformEmail = ''
let totpUri = ''
const MARK = `plat${uniq()}`
let propertyId = ''

// --- TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s) ---
function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of input.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
  }
  const bytes: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

function totp(uri: string): string {
  const secret = new URL(uri).searchParams.get('secret') ?? ''
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)))
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest()
  const o = (h.at(-1) ?? 0) & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0')
}

async function raw(client: Client | null, method: string, path: string, headers = {}) {
  const h: Record<string, string> = { Origin: ORIGIN, ...headers }
  if (client?.cookie) h.Cookie = client.cookie
  let body: string | undefined
  if (method !== 'GET') {
    h['Content-Type'] = 'application/json'
    body = '{}'
  }
  const res = await t.app.request(path, { method, headers: h, body })
  const text = await res.text()
  return {
    status: res.status,
    length: res.headers.get('content-length'),
    body: text ? (JSON.parse(text) as unknown) : null,
  }
}

async function insertRequest(company: string, status = 'new') {
  const [row] = await t.admin<{ id: string }[]>`
    insert into public.partner_requests
      (company_name, nit, contact_name, contact_role, email, phone, cities, property_range,
       site_or_social, message, status, consent_at, ip)
    values (${company}, '900123456-7', 'Marta Gil', 'Gerente', ${`marta-${uniq()}@${TEST_DOMAIN}`},
      '+573005550101', 'Medellín, Envigado', '21-100', 'https://instagram.com/x',
      'Queremos publicar con ustedes', ${status}, now(), '203.0.113.9')
    returning id`
  if (!row) throw new Error('no se insertó la solicitud')
  return row.id
}

async function portalTitles(): Promise<string[]> {
  const res = await t.app.request(`/public/portal/properties?search=${MARK}`)
  const body = (await res.json()) as { data: PortalPropertyPage }
  return body.data.items.map((p) => p.title)
}

beforeAll(async () => {
  t = await buildIntApp({ BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN })
  owner = createSqlClient(urls().owner, { max: 1 })

  tenantA = await registerTenant(t.app, `Plataforma A ${uniq()}`)
  actors.admin = tenantA.client
  actors.agent = (await addMember(t, tenantA.client, 'agent')).client
  actors.read_only = (await addMember(t, tenantA.client, 'read_only')).client
  actors.anonymous = new Client(t.app)
  const key = await tenantA.client.post<ApiKeyCreated>('/v1/api-keys', {
    name: 'plataforma',
    scopes: ['write'],
  })
  apiKey = key.body.data.key

  // Superadministrador: una cuenta de OTRA inmobiliaria a la que la CLI concede el rol.
  const host = await registerTenant(t.app, `Plataforma Host ${uniq()}`)
  platform = host.client
  platformEmail = host.email
  const granted = await grantPlatformAdmin(owner, platformEmail, 'test')
  expect(granted).toMatchObject({ ok: true, status: 'granted', twoFactorEnabled: false })

  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, is_for_rent, price, city,
       state, images, status)
    values (${tenantA.tenantId}, ${`${MARK} Apto`}, 'apartment', 'sale', true, false, 350000000,
      'Medellín', 'Antioquia', '{/media/a/1.jpg}', 'active')
    returning id`
  propertyId = p?.id ?? ''
}, 120_000)

afterAll(async () => {
  await t.su`delete from public.partner_requests where email like ${`%@${TEST_DOMAIN}`}`
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('rol de plataforma: alta solo por la CLI (rol dueño)', () => {
  it('app_admin (la API) puede leer platform_admins pero NO escribirla', async () => {
    const [{ n } = { n: 0 }] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.platform_admins`
    expect(n).toBeGreaterThan(0)
    await expect(
      t.admin`insert into public.platform_admins (user_id, granted_by)
        values (${tenantA.userId}, 'api')`,
    ).rejects.toThrow(/permission denied/)
    await expect(t.admin`update public.platform_admins set revoked_at = null`).rejects.toThrow(
      /permission denied/,
    )
  })

  it('la CLI no crea cuentas: un correo inexistente no recibe el rol', async () => {
    expect(await grantPlatformAdmin(owner, `nadie-${uniq()}@${TEST_DOMAIN}`, 'test')).toEqual({
      ok: false,
      reason: 'user_not_found',
    })
    const rows = await listPlatformAdmins(owner)
    expect(rows.find((r) => r.email === platformEmail)?.revokedAt).toBeNull()
  })

  it('la API no tiene ninguna ruta que conceda el rol', () => {
    for (const r of t.app.routes) {
      expect(`${r.method} ${r.path}`).not.toMatch(/platform[-_]?admin|superadmin/i)
    }
  })
})

describe('2FA obligatoria para el superadministrador', () => {
  it('sin 2FA: la sesión exige configurarla y /platform responde 403 MFA_SETUP_REQUIRED', async () => {
    const session = await platform.get<AuthSession>('/auth/get-session')
    const s = session.body as unknown as AuthSession
    expect(s.user.platformAdmin).toBe(true)
    expect(s.session.mfaSetupRequired).toBe(true)
    const me = await platform.get('/platform/me')
    expect(me.status).toBe(403)
    expect(me.body.error.code).toBe('MFA_SETUP_REQUIRED')
  })

  it('con 2FA activa entra a la consola', async () => {
    const enable = await platform.post('/auth/two-factor/enable', { password: PASSWORD })
    expect(enable.status).toBe(200)
    totpUri = (enable.body as unknown as { totpURI: string }).totpURI
    expect(
      (await platform.post('/auth/two-factor/verify-totp', { code: totp(totpUri) })).status,
    ).toBe(200)
    const me = await platform.get<PlatformMe>('/platform/me')
    expect(me.status).toBe(200)
    expect(me.body.data).toMatchObject({ email: platformEmail, role: 'superadmin' })
    expect(me.body.data.permissions).toContain('platform:tenants:manage')
  })
})

describe('marca de superadministrador en la sesión y contadores del menú ', () => {
  it('solo el superadministrador recibe `platformAdmin`; los 3 roles de inmobiliaria, ni el campo', async () => {
    const s = (await platform.get('/auth/get-session')).body as unknown as AuthSession
    expect(s.user.platformAdmin).toBe(true)
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      const r = (await actors[role].get('/auth/get-session')).body as unknown as AuthSession
      expect(r.user.role, role).toBe(role)
      expect('platformAdmin' in r.user, role).toBe(false)
      expect(JSON.stringify(r), role).not.toMatch(/platform/i)
    }
  })

  it('el resumen da los conteos del menú (solicitudes nuevas y moderación); al admin normal, 404 genérico', async () => {
    const before = await platform.get<PlatformOverview>('/platform/overview')
    expect(before.status).toBe(200)
    const id = await insertRequest(`Menú ${uniq()}`)
    const after = await platform.get<PlatformOverview>('/platform/overview')
    expect(after.body.data.requests.new).toBe(before.body.data.requests.new + 1)
    expect(after.body.data.moderation).toMatchObject({
      pendingProperties: expect.any(Number),
      mediaInReview: expect.any(Number),
    })
    const denied = await raw(actors.admin, 'GET', '/platform/overview')
    expect(denied.status).toBe(404)
    expect(denied.body).toEqual(GENERIC_NOT_FOUND)
    await t.su`delete from public.partner_requests where id = ${id}`
  })
})

describe('matriz /platform × actor (generada desde app.routes)', () => {
  const endpoints = () => {
    const seen = new Set<string>()
    const out: { method: string; path: string }[] = []
    for (const r of t.app.routes) {
      if (r.method === 'ALL' || !r.path.startsWith('/platform/')) continue
      const k = `${r.method} ${r.path}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push({ method: r.method, path: r.path })
    }
    return out
  }
  const concrete = (p: string) => p.replace(/:(\w+)/g, () => randomUUID())

  it('toda ruta de /platform está declarada y viceversa', () => {
    const keys = endpoints().map((e) => `${e.method} ${e.path}`)
    expect(new Set(keys)).toEqual(new Set(Object.keys(PLATFORM_ROUTE_POLICIES)))
  })

  it('anónimo, usuarios de inmobiliaria (3 roles) y API key → 404 genérico en TODAS', async () => {
    const failures: string[] = []
    const missing = await raw(null, 'GET', `/platform/no-existe-${uniq()}`)
    expect(missing.status).toBe(404)
    for (const e of endpoints()) {
      const path = concrete(e.path)
      const cases: [string, Client | null, Record<string, string>][] = [
        ['anonymous', null, {}],
        ['admin', actors.admin, {}],
        ['agent', actors.agent, {}],
        ['read_only', actors.read_only, {}],
        ['api_key', null, { Authorization: `Bearer ${apiKey}` }],
        // API key acompañada de la cookie del superadministrador: tampoco pasa.
        ['api_key+platform', platform, { Authorization: `Bearer ${apiKey}` }],
      ]
      for (const [label, client, headers] of cases) {
        const r = await raw(client, e.method, path, headers)
        if (r.status !== 404 || JSON.stringify(r.body) !== JSON.stringify(GENERIC_NOT_FOUND)) {
          failures.push(`${label} ${e.method} ${e.path} → ${r.status} ${JSON.stringify(r.body)}`)
        }
        if (r.length !== missing.length) failures.push(`${label} ${e.method} ${e.path}: longitud`)
      }
    }
    expect(failures).toEqual([])
  })

  it('superadministrador con 2FA: ninguna ruta responde 401/403 ni 5xx', async () => {
    const failures: string[] = []
    for (const e of endpoints()) {
      const r = await raw(platform, e.method, concrete(e.path))
      if (r.status === 401 || r.status === 403 || r.status >= 500) {
        failures.push(`${e.method} ${e.path} → ${r.status} ${JSON.stringify(r.body)}`)
      }
      if (r.status === 404 && JSON.stringify(r.body) !== JSON.stringify(GENERIC_NOT_FOUND)) {
        failures.push(`${e.method} ${e.path}: 404 no genérico`)
      }
    }
    expect(failures).toEqual([])
  })

  it('escrituras desde un origen no permitido → 403 genérico', async () => {
    const r = await raw(platform, 'PATCH', `/platform/tenants/${tenantA.tenantId}`, {
      Origin: 'https://atacante.example',
    })
    expect(r.status).toBe(403)
  })

  it('el intento de un usuario de inmobiliaria queda auditado (access.denied)', async () => {
    await raw(actors.agent, 'GET', '/platform/tenants')
    await new Promise((resolve) => setTimeout(resolve, 200))
    const rows = await t.admin<{ entity_id: string }[]>`
      select entity_id from public.audit_log
       where tenant_id = ${tenantA.tenantId} and action = 'access.denied'
         and diff ->> 'surface' = 'platform'`
    expect(rows.map((r) => r.entity_id)).toContain('GET /platform/tenants')
  })
})

describe('solicitud → contactada → aprobada → inmobiliaria + invitación', () => {
  let requestId = ''
  const slug = `inmo-${uniq()}`
  const adminEmail = `nuevo-admin-${uniq()}@${TEST_DOMAIN}`

  it('lista con filtro por estado y búsqueda; detalle completo', async () => {
    requestId = await insertRequest(`Inmobiliaria ${MARK}`)
    await insertRequest(`Otra ${MARK}`, 'rejected')
    const list = await platform.get<Paginated<PartnerRequestSummary>>(
      `/platform/partner-requests?status=new&q=${MARK}`,
    )
    expect(list.status).toBe(200)
    expect(list.body.data.items.map((i) => i.id)).toEqual([requestId])
    const rejected = await platform.get<Paginated<PartnerRequestSummary>>(
      `/platform/partner-requests?status=rejected&q=${MARK}`,
    )
    expect(rejected.body.data.total).toBe(1)
    const detail = await platform.get<PartnerRequestDetail>(
      `/platform/partner-requests/${requestId}`,
    )
    expect(detail.body.data).toMatchObject({
      companyName: `Inmobiliaria ${MARK}`,
      nit: '900123456-7',
      propertyRange: '21-100',
      status: 'new',
      notes: null,
      tenant: null,
    })
    // La IP del formulario nunca sale por la API.
    expect(JSON.stringify(detail.body)).not.toContain('203.0.113.9')
  })

  it('marcar contactada con notas internas (auditado, sin copiar las notas)', async () => {
    const r = await platform.patch<PartnerRequestDetail>(
      `/platform/partner-requests/${requestId}`,
      {
        status: 'contacted',
        notes: 'Llamada el martes; quieren 60 inmuebles',
      },
    )
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({
      status: 'contacted',
      notes: 'Llamada el martes; quieren 60 inmuebles',
      hasNotes: true,
    })
    expect(r.body.data.reviewedBy?.fullName).toBeTruthy()
    const audit = await t.admin<{ action: string; diff: Record<string, unknown> }[]>`
      select action, diff from public.audit_log
       where entity = 'partner_request' and entity_id = ${requestId} and actor_type = 'platform'
       order by created_at`
    expect(audit.map((a) => a.action)).toEqual([
      'partner_request.status_changed',
      'partner_request.notes_updated',
    ])
    expect(JSON.stringify(audit)).not.toContain('martes')
    // `approved` no se fija a mano.
    const manual = await platform.patch(`/platform/partner-requests/${requestId}`, {
      status: 'approved',
    })
    expect(manual.status).toBe(400)
  })

  it('aprobar y crear: tenant + admin invitado SIN contraseña + correo de invitación', async () => {
    const r = await platform.post<PartnerRequestApproveResult>(
      `/platform/partner-requests/${requestId}/approve`,
      {
        tenantName: `Inmobiliaria ${MARK}`,
        slug,
        city: 'Medellín',
        portalEnabled: false,
        contactNumber: '+573005550103',
        adminFullName: 'Marta Gil',
        adminEmail,
        adminPhone: '+573005550101',
      },
    )
    expect(r.status).toBe(201)
    const { request, tenant, invitation } = r.body.data
    expect(request.status).toBe('approved')
    expect(request.tenant?.slug).toBe(slug)
    expect(tenant).toMatchObject({
      slug,
      city: 'Medellín',
      status: 'active',
      portalEnabled: false,
      visibleInPortal: false,
    })
    expect(tenant.admins).toEqual([
      expect.objectContaining({ email: adminEmail, status: 'invited' }),
    ])
    expect(invitation).toEqual({ email: adminEmail, emailSent: true, inviteUrl: null })

    // La plataforma nunca fijó contraseña: no hay cuenta de credenciales hasta la invitación.
    const [acc] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from auth.account a join auth."user" u on u.id = a.user_id
       where u.email = ${adminEmail}`
    expect(acc?.n).toBe(0)

    // Reenviar la invitación mientras no la active (el enlace anterior queda invalidado).
    const resend = await platform.post<PlatformInvitation>(
      `/platform/tenants/${tenant.id}/resend-invite`,
    )
    expect(resend.status).toBe(200)
    expect(resend.body.data).toEqual({ email: adminEmail, emailSent: true, inviteUrl: null })

    // El administrador crea SU contraseña con el enlace y entra a su panel.
    const reset = await new Client(t.app).post('/auth/reset-password', {
      token: tokenFromOutbox(t.outbox, adminEmail),
      newPassword: MEMBER_PASSWORD,
    })
    expect(reset.status).toBe(200)
    const newAdmin = new Client(t.app)
    await newAdmin.signIn(adminEmail, MEMBER_PASSWORD)
    const settings = await newAdmin.get<{ slug: string }>('/v1/tenant')
    expect(settings.status).toBe(200)
    expect(settings.body.data.slug).toBe(slug)
    // …y para él la consola de plataforma no existe.
    expect((await newAdmin.get('/platform/tenants')).status).toBe(404)

    const audit = await t.admin<{ action: string; actor_type: string }[]>`
      select action, actor_type from public.audit_log where tenant_id = ${tenant.id}
       order by created_at`
    expect(audit).toEqual(
      expect.arrayContaining([
        { action: 'tenant.created_by_platform', actor_type: 'platform' },
        { action: 'partner_request.approved', actor_type: 'platform' },
      ]),
    )
  })

  it('aprobada es final; slug o correo repetidos → 409 con el campo', async () => {
    expect(
      (await platform.patch(`/platform/partner-requests/${requestId}`, { status: 'new' })).status,
    ).toBe(409)
    const again = await platform.post(`/platform/partner-requests/${requestId}/approve`, {
      tenantName: 'Xy Zeta',
      slug: `otro-${uniq()}`,
      city: 'Cali',
      portalEnabled: true,
      contactNumber: '+573005550103',
      adminFullName: 'X Y',
      adminEmail: `x-${uniq()}@${TEST_DOMAIN}`,
    })
    expect(again.status).toBe(409)
    const other = await insertRequest(`Tercera ${MARK}`)
    const dupSlug = await platform.post(`/platform/partner-requests/${other}/approve`, {
      tenantName: 'Tercera',
      slug,
      city: 'Cali',
      portalEnabled: true,
      contactNumber: '+573005550103',
      adminFullName: 'Tercera Persona',
      adminEmail: `t-${uniq()}@${TEST_DOMAIN}`,
    })
    expect(dupSlug.status).toBe(409)
    expect(JSON.stringify(dupSlug.body.error.details)).toContain('slug')
    const dupEmail = await platform.post(`/platform/partner-requests/${other}/approve`, {
      tenantName: 'Tercera',
      slug: `tercera-${uniq()}`,
      city: 'Cali',
      portalEnabled: true,
      contactNumber: '+573005550103',
      adminFullName: 'Tercera Persona',
      adminEmail,
    })
    expect(dupEmail.status).toBe(409)
    expect(dupEmail.body.error.code).toBe('USER_ALREADY_EXISTS')
    // Nada quedó a medias: la tercera sigue nueva y no se creó su tenant.
    const d = await platform.get<PartnerRequestDetail>(`/platform/partner-requests/${other}`)
    expect(d.body.data.status).toBe('new')
  })

  it('contacto público obligatorio al aprobar : sin número 400; WhatsApp o teléfono', async () => {
    const approve = (id: string, extra: Record<string, unknown>) =>
      platform.post<PartnerRequestApproveResult>(`/platform/partner-requests/${id}/approve`, {
        tenantName: `Contacto ${uniq()}`,
        slug: `contacto-${uniq()}`,
        city: 'Cali',
        portalEnabled: true,
        adminFullName: 'Ana Ruiz',
        adminEmail: `ana-${uniq()}@${TEST_DOMAIN}`,
        ...extra,
      })
    const req = await insertRequest(`Contacto ${MARK}`)
    const missing = await approve(req, {})
    expect(missing.status).toBe(400)
    expect(JSON.stringify(missing.body.error.details)).toContain('contactNumber')
    const invalid = await approve(req, { contactNumber: '123' })
    expect(invalid.status).toBe(400)
    const phone = await approve(req, { contactNumber: '604 444 5566', contactIsWhatsapp: false })
    expect(phone.status).toBe(201)
    const [row] = await t.admin<{ ps: Record<string, unknown> }[]>`
      select public_settings as ps from public.tenants where id = ${phone.body.data.tenant.id}`
    expect(row?.ps).toMatchObject({ contact_phone: '+576044445566', whatsapp_contact: null })
    const req2 = await insertRequest(`Contacto2 ${MARK}`)
    const wa = await approve(req2, { contactNumber: '3001234567' })
    expect(wa.status).toBe(201)
    const [row2] = await t.admin<{ ps: Record<string, unknown> }[]>`
      select public_settings as ps from public.tenants where id = ${wa.body.data.tenant.id}`
    expect(row2?.ps).toMatchObject({ whatsapp_contact: '+573001234567', contact_phone: null })
  })

  it('ya activada, reenviar la invitación → 409', async () => {
    const list = await platform.get<Paginated<PlatformTenantSummary>>(`/platform/tenants?q=${slug}`)
    const id = list.body.data.items[0]?.id ?? ''
    const resend = await platform.post(`/platform/tenants/${id}/resend-invite`)
    expect(resend.status).toBe(409)
  })
})

describe('inmobiliarias: conteos, publicación en el portal y suspensión', () => {
  it('lista con conteos de propiedades, leads y usuarios', async () => {
    const list = await platform.get<Paginated<PlatformTenantSummary>>(
      `/platform/tenants?q=${encodeURIComponent(tenantA.tenantSlug)}`,
    )
    expect(list.status).toBe(200)
    const a = list.body.data.items.find((i) => i.id === tenantA.tenantId)
    expect(a?.counts).toMatchObject({ properties: 1, activeProperties: 1, users: 3 })
    expect(a?.visibleInPortal).toBe(true)
    const overview = await platform.get<PlatformOverview>('/platform/overview')
    expect(overview.body.data.tenants.total).toBeGreaterThanOrEqual(3)
  })

  it('suspender: aviso en la sesión del panel y sus propiedades salen del portal y del catálogo', async () => {
    expect(await portalTitles()).toEqual([`${MARK} Apto`])
    const r = await platform.post<PlatformTenantDetail>(
      `/platform/tenants/${tenantA.tenantId}/suspend`,
      { reason: 'Falta de pago acordado' },
    )
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({
      status: 'suspended',
      visibleInPortal: false,
      suspendedReason: 'Falta de pago acordado',
    })
    expect(await portalTitles()).toEqual([])
    expect((await t.app.request(`/public/catalog/${tenantA.tenantSlug}`)).status).toBe(404)
    expect(
      (await t.app.request(`/public/catalog/${tenantA.tenantSlug}/properties/${propertyId}`))
        .status,
    ).toBe(404)

    // El panel sigue funcionando, con el aviso en la sesión (sin el motivo interno).
    const session = (await actors.admin.get('/auth/get-session')).body as unknown as AuthSession
    expect(session.tenant.suspended).toBe(true)
    expect(JSON.stringify(session)).not.toContain('Falta de pago')
    expect((await actors.admin.get('/v1/properties')).status).toBe(200)
    // La inmobiliaria no puede reactivarse sola (columna fuera de su UPDATE).
    await expect(
      t.su.unsafe(
        `set role app_user; update public.tenants set status = 'active' where id = '${tenantA.tenantId}'`,
      ),
    ).rejects.toThrow(/permission denied/)
    await t.su.unsafe('reset role')

    const back = await platform.post<PlatformTenantDetail>(
      `/platform/tenants/${tenantA.tenantId}/reactivate`,
    )
    expect(back.body.data).toMatchObject({ status: 'active', suspendedReason: null })
    expect(await portalTitles()).toEqual([`${MARK} Apto`])
    const after = (await actors.admin.get('/auth/get-session')).body as unknown as AuthSession
    expect(after.tenant.suspended).toBeUndefined()
  })

  it('ocultar del portal (decisión de la plataforma) y volver a publicar', async () => {
    const off = await platform.patch<PlatformTenantDetail>(
      `/platform/tenants/${tenantA.tenantId}`,
      {
        portalEnabled: false,
      },
    )
    expect(off.body.data).toMatchObject({ portalEnabled: false, visibleInPortal: false })
    expect(await portalTitles()).toEqual([])
    const on = await platform.patch<PlatformTenantDetail>(`/platform/tenants/${tenantA.tenantId}`, {
      portalEnabled: true,
    })
    expect(on.body.data.visibleInPortal).toBe(true)
    expect(await portalTitles()).toEqual([`${MARK} Apto`])
  })

  it('la auditoría de plataforma lista las acciones con su inmobiliaria y actor', async () => {
    const audit = await platform.get<Paginated<PlatformAuditEntry>>(
      `/platform/audit-log?tenantId=${tenantA.tenantId}`,
    )
    expect(audit.status).toBe(200)
    expect(audit.body.data.items.map((i) => i.action)).toEqual([
      'tenant.portal_enabled',
      'tenant.portal_disabled',
      'tenant.reactivated',
      'tenant.suspended',
    ])
    expect(audit.body.data.items[0]?.actor?.fullName).toBeTruthy()
    const prefixed = await platform.get<Paginated<PlatformAuditEntry>>(
      '/platform/audit-log?action=partner_request.',
    )
    expect(prefixed.body.data.items.every((i) => i.action.startsWith('partner_request.'))).toBe(
      true,
    )
    // Cada acción sobre una solicitud identifica a qué empresa se refiere.
    const changed = prefixed.body.data.items.find(
      (i) => i.action === 'partner_request.status_changed',
    )
    expect(changed?.request?.companyName).toBe(`Inmobiliaria ${MARK}`)
  })
})

describe('retirar el rol', () => {
  it('revocado por la CLI: la consola vuelve a no existir para esa cuenta', async () => {
    expect(await revokePlatformAdmin(owner, platformEmail, 'test')).toMatchObject({
      status: 'revoked',
    })
    const r = await raw(platform, 'GET', '/platform/me')
    expect(r.status).toBe(404)
    expect(r.body).toEqual(GENERIC_NOT_FOUND)
    expect((await platform.get('/v1/properties')).status).toBe(200)
  })
})
