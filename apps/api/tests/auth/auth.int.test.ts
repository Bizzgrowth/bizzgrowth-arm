import {
  authSessionSchema,
  type Me,
  meSchema,
  ROLE_PERMISSIONS,
  type User,
  type UserInviteResult,
  userInviteResultSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  PASSWORD,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../support/int-app'

let t: IntApp

beforeAll(async () => {
  // Cubre el cupo de usuarios del plan (402): límites de plan ENCENDIDOS (por defecto apagados).
  t = await buildIntApp({ PLAN_LIMITS_ENABLED: 'true' })
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('registro de inmobiliaria', () => {
  it('crea tenant + admin + automatizaciones + canal y deja la sesión abierta', async () => {
    const { client, tenantId, tenantSlug, userId } = await registerTenant(
      t.app,
      'Inmobiliaria Ñandú Prueba',
    )
    expect(tenantSlug).toMatch(/^inmobiliaria-nandu-prueba/)
    expect(client.cookie).toContain('inmo.session_token=')

    const session = await client.get('/auth/get-session')
    expect(session.status).toBe(200)
    const s = authSessionSchema.parse(session.body)
    expect(s).toMatchObject({
      user: { id: userId, role: 'admin' },
      tenant: { id: tenantId, slug: tenantSlug, timezone: 'America/Bogota' },
    })

    const [counts] = await t.admin`
      select (select count(*)::int from public.tenant_automations where tenant_id = ${tenantId}) as automations,
             (select count(*)::int from public.whatsapp_numbers n
                join public.whatsapp_channels c on c.id = n.active_channel_id
                where n.tenant_id = ${tenantId} and n.is_default and c.provider = 'evolution') as channels,
             (select settings->>'timezone' from public.tenants where id = ${tenantId}) as tz,
             (select public_settings->>'whatsapp_contact' from public.tenants where id = ${tenantId}) as contact`
    expect(counts).toEqual({
      automations: 8, // + seguimiento de clientes fríos y encuesta (apagadas)
      channels: 1,
      tz: 'America/Bogota',
      contact: '+573005550101',
    })
  })

  it('mismo nombre → slug distinto', async () => {
    const name = `Gemela ${uniq()}`
    const a = await registerTenant(t.app, name)
    const b = await registerTenant(t.app, name)
    expect(b.tenantSlug).not.toBe(a.tenantSlug)
    expect(b.tenantSlug.startsWith(a.tenantSlug)).toBe(true)
  })

  it('correo repetido → 409 USER_ALREADY_EXISTS sin crear nada', async () => {
    const { email } = await registerTenant(t.app)
    const res = await new Client(t.app).post('/auth/register-tenant', {
      tenantName: 'Duplicada SA',
      fullName: 'Otra Persona',
      email,
      password: PASSWORD,
    })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('USER_ALREADY_EXISTS')
  })

  it('valida la entrada (contraseña débil) con 400 uniforme', async () => {
    const res = await new Client(t.app).post('/auth/register-tenant', {
      tenantName: 'X',
      fullName: 'Y',
      email: 'no-es-correo',
      password: 'debil',
    })
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
  })

  it('sin AUTH_PUBLIC_REGISTRATION (producción) register-tenant es el 404 genérico', async () => {
    const prod = await buildIntApp({ AUTH_PUBLIC_REGISTRATION: 'false' })
    try {
      const body = {
        tenantName: 'No Debe Existir',
        fullName: 'Nadie',
        email: `nadie-${uniq()}@${TEST_DOMAIN}`,
        password: PASSWORD,
      }
      const res = await new Client(prod.app).post('/auth/register-tenant', body)
      const missing = await new Client(prod.app).post('/auth/ruta-que-no-existe', body)
      expect(res.status).toBe(404)
      // Idéntico a una ruta inexistente: no revela que el registro existió.
      expect(res.body).toEqual(missing.body)
      expect(res.headers.get('set-cookie')).toBeNull()
      const [row] =
        await prod.admin`select count(*)::int as n from auth."user" where email = ${body.email}`
      expect(row?.n).toBe(0)
    } finally {
      await prod.close()
    }
  })

  it('el registro público de Better Auth está deshabilitado', async () => {
    const res = await new Client(t.app).post('/auth/sign-up/email', {
      email: `x-${uniq()}@${TEST_DOMAIN}`,
      password: PASSWORD,
      name: 'X',
    })
    expect(res.status).toBeGreaterThanOrEqual(400)
  })
})

describe('inicio de sesión y /auth/me', () => {
  it('usuario del seed: login, me con permisos, logout', async () => {
    const c = new Client(t.app)
    await c.signIn('consulta@andina-propiedades.test', 'Lectura123!Dev')
    const me = await c.get<Me>('/auth/me')
    expect(me.status).toBe(200)
    const parsed = meSchema.parse(me.body.data)
    expect(parsed.role).toBe('read_only')
    expect(parsed.tenant.slug).toBe('andina-propiedades')
    expect(parsed.tenant.timezone).toMatch(/^[A-Za-z]+\/[A-Za-z_]+/)
    // Matriz única de contracts: lectura de la operación + su chat IA.
    expect(parsed.permissions).toEqual([...ROLE_PERMISSIONS.read_only])
    expect(parsed.permissions).not.toContain('settings:read')

    await c.post('/auth/sign-out')
    expect((await c.get('/auth/me')).status).toBe(401)
  })

  it('contraseña incorrecta → 401 con el mensaje genérico', async () => {
    const res = await new Client(t.app).post('/auth/sign-in/email', {
      email: 'admin@andina-propiedades.test',
      password: 'Incorrecta123',
    })
    expect(res.status).toBe(401)
    expect(res.body).toEqual({
      code: 'INVALID_EMAIL_OR_PASSWORD',
      message: 'Correo o contraseña incorrectos',
    })
  })

  it('sin sesión: get-session devuelve null y /auth/me 401', async () => {
    const c = new Client(t.app)
    expect((await c.get('/auth/get-session')).body).toBeNull()
    expect((await c.get('/auth/me')).status).toBe(401)
  })
})

describe('recuperación de contraseña', () => {
  it('olvidé → correo con enlace → nueva contraseña → login (sesiones viejas revocadas)', async () => {
    const { client: old, email } = await registerTenant(t.app)
    const anon = new Client(t.app)
    const req = await anon.post('/auth/request-password-reset', {
      email,
      redirectTo: 'http://localhost:5180/reset-password',
    })
    expect(req.status).toBe(200)
    await t.deps.auth.security.flush()
    const mail = t.outbox.find((m) => m.to === email)
    expect(mail?.subject).toContain('Restablece')
    expect(mail?.text).toContain('http://localhost:5180/reset-password?token=')
    const token = tokenFromOutbox(t.outbox, email)

    const reset = await anon.post('/auth/reset-password', {
      token,
      newPassword: 'Nueva Clave del Faro 456',
    })
    expect(reset.status).toBe(200)
    // El token es de un solo uso.
    expect(
      (await anon.post('/auth/reset-password', { token, newPassword: 'Otra Clave del Río 789' }))
        .status,
    ).toBe(400)
    // Sesión anterior revocada; la contraseña vieja ya no sirve; la nueva sí.
    expect((await old.get('/auth/me')).status).toBe(401)
    expect((await anon.post('/auth/sign-in/email', { email, password: PASSWORD })).status).toBe(401)
    await new Client(t.app).signIn(email, 'Nueva Clave del Faro 456')
    // Aviso por correo del restablecimiento.
    await t.deps.auth.security.flush()
    expect(t.outbox.filter((m) => m.to === email).map((m) => m.subject)).toContain(
      'Cambio de contraseña en Bizzgrowth ARM',
    )
  })

  it('correo inexistente: 200 sin revelar nada y sin enviar correo', async () => {
    const before = t.outbox.length
    const res = await new Client(t.app).post('/auth/request-password-reset', {
      email: `nadie-${uniq()}@${TEST_DOMAIN}`,
    })
    expect(res.status).toBe(200)
    await t.deps.auth.security.flush()
    expect(t.outbox.length).toBe(before)
  })
})

describe('equipo: invitación, roles, desactivar y eliminar', () => {
  it('invitar → correo → crear contraseña → login; límite del plan (3 usuarios)', async () => {
    const { client: admin, tenantId } = await registerTenant(t.app)
    const inviteEmail = `agente-${uniq()}@${TEST_DOMAIN}`
    const inv = await admin.post<UserInviteResult>('/v1/users/invite', {
      email: inviteEmail,
      fullName: 'Agente Invitado',
      role: 'agent',
      phone: '3015550102',
    })
    expect(inv.status).toBe(201)
    expect(inv.body.data).toMatchObject({
      emailSent: true,
      inviteUrl: null,
      user: { status: 'invited', role: 'agent', tenantId, phone: '+573015550102' },
    })
    const mail = t.outbox.find((m) => m.to === inviteEmail)
    expect(mail?.subject).toContain('Invitación')
    expect(mail?.text).toContain('invite=1')

    // Sin contraseña todavía no puede entrar.
    expect(
      (
        await new Client(t.app).post('/auth/sign-in/email', {
          email: inviteEmail,
          password: PASSWORD,
        })
      ).status,
    ).toBe(401)

    const token = tokenFromOutbox(t.outbox, inviteEmail)
    expect(
      (
        await new Client(t.app).post('/auth/reset-password', {
          token,
          newPassword: 'Agente con clave larga 2026',
        })
      ).status,
    ).toBe(200)
    const agent = new Client(t.app)
    await agent.signIn(inviteEmail, 'Agente con clave larga 2026')
    const me = await agent.get<Me>('/auth/me')
    expect(me.body.data).toMatchObject({ role: 'agent', tenant: { id: tenantId } })
    const listed = await admin.get<{ items: User[] }>('/v1/users')
    expect(listed.body.data.items.find((u) => u.email === inviteEmail)?.status).toBe('active')

    // El agente no puede invitar.
    expect(
      (
        await agent.post('/v1/users/invite', {
          email: `x-${uniq()}@${TEST_DOMAIN}`,
          fullName: 'Nadie',
        })
      ).status,
    ).toBe(403)

    // Tercer usuario OK; el cuarto excede el plan esencial (3).
    expect(
      (
        await admin.post('/v1/users/invite', {
          email: `ro-${uniq()}@${TEST_DOMAIN}`,
          fullName: 'Solo Lectura',
          role: 'read_only',
        })
      ).status,
    ).toBe(201)
    const over = await admin.post('/v1/users/invite', {
      email: `extra-${uniq()}@${TEST_DOMAIN}`,
      fullName: 'Excedente',
    })
    expect(over.status).toBe(402)
    expect(over.body.error).toMatchObject({
      code: 'PLAN_LIMIT',
      details: { resource: 'users', current: 3, limit: 3 },
    })
  })

  it('correo ya registrado en SU equipo → 409', async () => {
    const { client: admin, email } = await registerTenant(t.app)
    const res = await admin.post('/v1/users/invite', { email, fullName: 'Repetido' })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('USER_ALREADY_EXISTS')
  })

  it('SEC-35: correo de OTRA inmobiliaria → misma respuesta que uno nuevo, sin crear nada', async () => {
    const { client: admin, tenantId } = await registerTenant(t.app)
    const other = await registerTenant(t.app)
    const fresh = await admin.post<UserInviteResult>('/v1/users/invite', {
      email: `nuevo-${uniq()}@${TEST_DOMAIN}`,
      fullName: 'Persona Nueva',
    })
    const taken = await admin.post<UserInviteResult>('/v1/users/invite', {
      email: other.email,
      fullName: 'Robo de Usuario',
    })
    // Antes: 409 USER_ALREADY_EXISTS (oráculo de correos entre inmobiliarias).
    expect(taken.status).toBe(fresh.status)
    expect(taken.status).toBe(201)
    expect(userInviteResultSchema.parse(taken.body.data)).toMatchObject({
      emailSent: fresh.body.data.emailSent,
      inviteUrl: null,
      user: { email: other.email, status: 'invited', role: 'agent', tenantId },
    })
    expect(Object.keys(taken.body.data.user).sort()).toEqual(
      Object.keys(fresh.body.data.user).sort(),
    )
    const rows = await t.admin<{ tenant_id: string }[]>`
      select tenant_id from public.users where email = ${other.email}`
    expect(rows).toEqual([{ tenant_id: other.tenantId }])
    // El dueño del correo recibe un aviso, nunca un enlace para crear contraseña.
    const mail = [...t.outbox].reverse().find((m) => m.to === other.email)
    expect(mail?.subject).toBe('Intento de invitación con tu correo en Bizzgrowth ARM')
    expect(mail?.text).not.toMatch(/reset-password/)
    // Queda en la auditoría de plataforma, no en la del tenant que invitó.
    const audits = await t.admin<{ tenant_id: string | null }[]>`
      select tenant_id from public.audit_log where action = 'user.invite_existing_account'
        and diff->>'invitingTenantId' = ${tenantId}`
    expect(audits).toEqual([{ tenant_id: null }])
  })

  it('sin SMTP: la invitación devuelve el enlace para compartir', async () => {
    const noMail = await buildIntApp({}, { noEmail: true })
    try {
      const { client: admin } = await registerTenant(noMail.app)
      const res = await admin.post<UserInviteResult>('/v1/users/invite', {
        email: `sin-correo-${uniq()}@${TEST_DOMAIN}`,
        fullName: 'Sin Correo',
      })
      expect(res.status).toBe(201)
      expect(res.body.data.emailSent).toBe(false)
      expect(res.body.data.inviteUrl).toMatch(/\/reset-password\?token=.+&invite=1$/)
    } finally {
      await noMail.close()
    }
  })

  it('desactivar: bloquea login (error genérico) y cierra sesiones; reactivar; no a sí mismo; último admin; cambio de rol cierra sesiones', async () => {
    const { client: admin, userId: adminId } = await registerTenant(t.app)
    const email = `desact-${uniq()}@${TEST_DOMAIN}`
    const inv = await admin.post<UserInviteResult>('/v1/users/invite', {
      email,
      fullName: 'Por Desactivar',
      role: 'admin',
    })
    const targetId = inv.body.data.user.id
    await new Client(t.app).post('/auth/reset-password', {
      token: tokenFromOutbox(t.outbox, email),
      newPassword: 'Desactivar clave larga 77',
    })
    const target = new Client(t.app)
    await target.signIn(email, 'Desactivar clave larga 77')
    expect((await target.get('/auth/me')).status).toBe(200)

    const off = await admin.post<User>(`/v1/users/${targetId}/deactivate`)
    expect(off.status).toBe(200)
    expect(off.body.data.status).toBe('inactive')
    expect((await target.get('/auth/me')).status).toBe(401)
    const blocked = await new Client(t.app).post('/auth/sign-in/email', {
      email,
      password: 'Desactivar clave larga 77',
    })
    // Mismo error que una contraseña incorrecta: no revela que la cuenta existe y está desactivada.
    expect(blocked.status).toBe(401)
    expect(blocked.body).toEqual({
      code: 'INVALID_EMAIL_OR_PASSWORD',
      message: 'Correo o contraseña incorrectos',
    })

    expect((await admin.post(`/v1/users/${targetId}/activate`)).body).toMatchObject({
      data: { status: 'active' },
    })

    const self = await admin.post(`/v1/users/${adminId}/deactivate`)
    expect(self.status).toBe(400)
    expect(self.body.error.code).toBe('CANNOT_MODIFY_SELF')

    // Con dos admins, degradar a uno está bien; degradar al último no. El cambio de rol cierra
    // las sesiones del afectado (vuelve a entrar con una sesión nueva y el rol nuevo).
    const beforeRole = new Client(t.app)
    await beforeRole.signIn(email, 'Desactivar clave larga 77')
    expect((await beforeRole.get('/auth/me')).status).toBe(200)
    expect((await admin.patch(`/v1/users/${targetId}`, { role: 'agent' })).status).toBe(200)
    expect((await beforeRole.get('/auth/me')).status).toBe(401)
    const other = new Client(t.app)
    await other.signIn(email, 'Desactivar clave larga 77')
    expect((await other.get<Me>('/auth/me')).body.data.role).toBe('agent')
    const lastAdmin = await admin.patch(`/v1/users/${adminId}`, { role: 'agent' })
    expect(lastAdmin.status).toBe(409)
    expect(lastAdmin.body.error.code).toBe('LAST_ADMIN')
  })

  it('eliminar: no a sí mismo; borra auth + perfil; otro tenant → 404', async () => {
    const { client: admin, userId: adminId } = await registerTenant(t.app)
    const { client: foreign } = await registerTenant(t.app)
    const email = `borrar-${uniq()}@${TEST_DOMAIN}`
    const inv = await admin.post<UserInviteResult>('/v1/users/invite', {
      email,
      fullName: 'Por Borrar',
    })
    const id = inv.body.data.user.id

    expect((await admin.del(`/v1/users/${adminId}`)).body.error.code).toBe('CANNOT_MODIFY_SELF')
    expect((await foreign.del(`/v1/users/${id}`)).status).toBe(404)
    expect((await foreign.get(`/v1/users/${id}`)).status).toBe(404)

    const del = await admin.del(`/v1/users/${id}`)
    expect(del.status).toBe(200)
    expect(del.body.data).toEqual({ id, deleted: true })
    const [left] = await t.admin`select count(*)::int as n from auth."user" where id = ${id}`
    expect(left?.n).toBe(0)
    const [audit] =
      await t.admin`select action from public.audit_log where entity_id = ${id} and action = 'user.deleted'`
    expect(audit?.action).toBe('user.deleted')
  })

  it('read_only del seed no puede escribir (solo GET)', async () => {
    const c = new Client(t.app)
    await c.signIn('consulta@andina-propiedades.test', 'Lectura123!Dev')
    expect((await c.get('/v1/users')).status).toBe(200)
    const res = await c.patch('/v1/users/me', { fullName: 'Cambio' })
    expect(res.status).toBe(403)
  })
})
