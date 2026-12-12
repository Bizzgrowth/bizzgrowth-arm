import { existsSync } from 'node:fs'
import path from 'node:path'
import { type Paginated, type User, userSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  TEST_DOMAIN,
  uniq,
} from '../../support/int-app'
import { addMember, MEMBER_PASSWORD } from './team.test-helper'

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Awaited<ReturnType<typeof addMember>>
let readerA: Awaited<ReturnType<typeof addMember>>

const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Equipo A ${uniq()}`)
  B = await registerTenant(t.app, `Equipo B ${uniq()}`)
  agentA = await addMember(t, A.client, 'agent', 'Agente Uno')
  readerA = await addMember(t, A.client, 'read_only', 'Lector Uno')
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('listado y detalle', () => {
  it('filtra por rol, activo y búsqueda; pagina', async () => {
    const all = await readerA.client.get<Paginated<User>>('/v1/users')
    expect(all.body.data.total).toBe(3)
    expect(all.body.data.items.every((u) => userSchema.safeParse(u).success)).toBe(true)
    const agents = await A.client.get<Paginated<User>>('/v1/users?role=agent')
    expect(agents.body.data.items.map((u) => u.fullName)).toEqual(['Agente Uno'])
    const search = await A.client.get<Paginated<User>>('/v1/users?search=lector')
    expect(search.body.data.items.map((u) => u.id)).toEqual([readerA.id])
    const page = await A.client.get<Paginated<User>>('/v1/users?pageSize=2&page=2')
    expect(page.body.data).toMatchObject({ total: 3, totalPages: 2 })
    expect(page.body.data.items).toHaveLength(1)
    const inactive = await A.client.get<Paginated<User>>('/v1/users?isActive=false')
    expect(inactive.body.data.total).toBe(0)
    expect((await A.client.get('/v1/users?role=jefe')).status).toBe(400)
  })

  it('detalle; usuario de otro tenant → 404', async () => {
    const got = await agentA.client.get<User>(`/v1/users/${readerA.id}`)
    expect(got.body.data).toMatchObject({ role: 'read_only', status: 'active' })
    expect((await B.client.get(`/v1/users/${agentA.id}`)).status).toBe(404)
    expect((await B.client.patch(`/v1/users/${agentA.id}`, { fullName: 'Hack' })).status).toBe(404)
  })
})

describe('edición por el admin (O-3)', () => {
  it('cambia nombre, teléfono (E.164), avatar y rol; sincroniza el nombre de la sesión', async () => {
    try {
      const res = await A.client.patch<User>(`/v1/users/${agentA.id}`, {
        fullName: 'Agente Editado',
        phone: '300 222 3344',
        avatarUrl: 'https://cdn.example.test/a.png',
        role: 'admin',
      })
      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({
        fullName: 'Agente Editado',
        phone: '+573002223344',
        avatarUrl: 'https://cdn.example.test/a.png',
        role: 'admin',
      })
      // El cambio de rol cierra sus sesiones (ASVS 7.2.4): vuelve a entrar con el rol nuevo.
      expect((await agentA.client.get('/auth/me')).status).toBe(401)
      await agentA.client.signIn(agentA.email, MEMBER_PASSWORD)
      const me = await agentA.client.get<{ user: { fullName: string } }>('/auth/me')
      expect(me.body.data.user.fullName).toBe('Agente Editado')
      const [audit] = await t.admin`select diff from public.audit_log
        where entity_id = ${agentA.id} and action = 'user.updated' order by created_at desc limit 1`
      expect(audit?.diff.role).toEqual({ from: 'agent', to: 'admin' })
    } finally {
      await A.client.patch(`/v1/users/${agentA.id}`, { role: 'agent' })
      await agentA.client.signIn(agentA.email, MEMBER_PASSWORD)
    }
  })

  it('validación y permisos: avatar inseguro, vacío, agente/lector no editan a otros', async () => {
    expect(
      (await A.client.patch(`/v1/users/${agentA.id}`, { avatarUrl: 'javascript:alert(1)' })).status,
    ).toBe(400)
    expect(
      (await A.client.patch(`/v1/users/${agentA.id}`, { avatarUrl: `/media/${B.tenantId}/x.png` }))
        .status,
    ).toBe(400)
    expect((await A.client.patch(`/v1/users/${agentA.id}`, {})).status).toBe(400)
    expect((await A.client.patch(`/v1/users/${agentA.id}`, { phone: '12' })).status).toBe(400)
    expect((await agentA.client.patch(`/v1/users/${readerA.id}`, { fullName: 'Xx' })).status).toBe(
      403,
    )
    expect((await readerA.client.patch(`/v1/users/${agentA.id}`, { fullName: 'Xx' })).status).toBe(
      403,
    )
  })

  it('no deja al tenant sin administrador (409 LAST_ADMIN)', async () => {
    const res = await A.client.patch(`/v1/users/${A.userId}`, { role: 'agent' })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('LAST_ADMIN')
  })
})

describe('perfil propio', () => {
  it('el agente edita su nombre y teléfono, pero no su rol', async () => {
    const res = await agentA.client.patch<User>('/v1/users/me', {
      fullName: 'Agente Propio',
      phone: '+57 301 000 0001',
    })
    expect(res.body.data).toMatchObject({
      fullName: 'Agente Propio',
      phone: '+573010000001',
      role: 'agent',
    })
    const role = await agentA.client.patch('/v1/users/me', { role: 'admin' })
    expect(role.status).toBe(400)
  })

  it('sube su avatar (firma real) y reemplaza el anterior; read_only no escribe', async () => {
    const send = async (c: Client, bytes: Uint8Array, type: string) => {
      const form = new FormData()
      form.set('file', new File([bytes], 'a.png', { type }))
      return c.call<User>('POST', '/v1/users/me/avatar', { form })
    }
    const first = await send(agentA.client, PNG, 'image/png')
    expect(first.status).toBe(200)
    expect(first.body.data.avatarUrl).toMatch(
      new RegExp(`^/media/${A.tenantId}/avatars/${agentA.id}-[0-9a-f-]+\\.png$`),
    )
    const file1 = path.join(t.storageRoot, (first.body.data.avatarUrl ?? '').replace('/media/', ''))
    expect(existsSync(file1)).toBe(true)
    const second = await send(agentA.client, PNG, 'image/png')
    expect(second.body.data.avatarUrl).not.toBe(first.body.data.avatarUrl)
    expect(existsSync(file1)).toBe(false)
    expect((await send(agentA.client, new TextEncoder().encode('hola'), 'image/png')).status).toBe(
      415,
    )
    expect((await send(agentA.client, PNG, 'image/svg+xml')).status).toBe(415)
    expect((await send(readerA.client, PNG, 'image/png')).status).toBe(403)
    expect((await readerA.client.patch('/v1/users/me', { fullName: 'Lector' })).status).toBe(403)
  })
})

describe('avatar con editor', () => {
  it('guarda original y encuadre, re-encuadra, y DELETE lo quita borrando archivos', async () => {
    const crop = { x: 0, y: 0, width: 100, height: 100, rotation: 0 }
    const fileOf = (url: string | null) =>
      path.join(t.storageRoot, (url?.split('?')[0] ?? '').replace('/media/', ''))
    const form = new FormData()
    form.set('file', new File([PNG], 'a.png', { type: 'image/png' }))
    form.set('source', new File([PNG], 'o.png', { type: 'image/png' }))
    form.set('crop', JSON.stringify(crop))
    const first = await agentA.client.call<User>('POST', '/v1/users/me/avatar', { form })
    expect(first.status).toBe(200)
    expect(first.body.data.avatarSourceUrl).toMatch(
      new RegExp(
        `^/media/${A.tenantId}/avatars/${agentA.id}-original-[0-9a-f-]+\\.png\\?exp=\\d+&sig=[\\w-]{43}$`,
      ),
    )
    expect(first.body.data.avatarCrop).toEqual(crop)

    const reframe = new FormData()
    reframe.set('file', new File([PNG], 'a.png', { type: 'image/png' }))
    reframe.set('crop', JSON.stringify({ ...crop, x: 5 }))
    const second = await agentA.client.call<User>('POST', '/v1/users/me/avatar', {
      form: reframe,
    })
    expect(second.body.data.avatarSourceUrl?.split('?')[0]).toBe(
      first.body.data.avatarSourceUrl?.split('?')[0],
    )
    expect(existsSync(fileOf(first.body.data.avatarUrl))).toBe(false)

    expect((await readerA.client.del('/v1/users/me/avatar')).status).toBe(403)
    const del = await agentA.client.del<User>('/v1/users/me/avatar')
    expect(del.status).toBe(200)
    expect(del.body.data.avatarUrl).toBeNull()
    expect(del.body.data.avatarSourceUrl).toBeNull()
    expect(existsSync(fileOf(second.body.data.avatarUrl))).toBe(false)
    expect(existsSync(fileOf(first.body.data.avatarSourceUrl))).toBe(false)
  })
})

describe('límite de usuarios del plan al reactivar', () => {
  it('límites ENCENDIDOS: con 3 cupos ocupados no se puede reactivar a un cuarto (402)', async () => {
    const on = await buildIntApp({ PLAN_LIMITS_ENABLED: 'true' })
    const onA = new Client(on.app)
    onA.cookie = A.client.cookie
    // A: admin + agente + lector = 3 (límite del plan esencial).
    const invite = await onA.post('/v1/users/invite', {
      email: `cuarto-${uniq()}@${TEST_DOMAIN}`,
      fullName: 'Cuarto Usuario',
    })
    expect(invite.status).toBe(402)
    expect((await A.client.post(`/v1/users/${readerA.id}/deactivate`)).status).toBe(200)
    const other = await addMember(t, A.client, 'agent', 'Reemplazo')
    const res = await onA.post(`/v1/users/${readerA.id}/activate`)
    expect(res.status).toBe(402)
    expect(res.body.error).toMatchObject({
      code: 'PLAN_LIMIT',
      details: { resource: 'users', current: 3, limit: 3 },
    })
    await A.client.post(`/v1/users/${other.id}/deactivate`)
    const ok = await onA.post<User>(`/v1/users/${readerA.id}/activate`)
    expect(ok.body.data).toMatchObject({ isActive: true, status: 'active' })
    await on.close()
  })

  it('límites APAGADOS (por defecto): un cuarto usuario se invita sin 402', async () => {
    const T = await registerTenant(t.app, `Equipo sin plan ${uniq()}`)
    await addMember(t, T.client, 'agent', 'Dos')
    await addMember(t, T.client, 'read_only', 'Tres')
    const res = await T.client.post('/v1/users/invite', {
      email: `cuarto-${uniq()}@${TEST_DOMAIN}`,
      fullName: 'Cuarto Usuario',
    })
    expect(res.status).toBe(201)
  })
})
