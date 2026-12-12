import {
  type AssistantState,
  type PropertyAssistantMediaLimit,
  type PropertyDetail,
  propertyDetailSchema,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'

/*
 * fotos/videos que el asistente puede enviar por WhatsApp (`assistantMedia`), elegidas por
 * quien publica: guardar y reordenar, borrar una foto la saca de la selección, tope editable en el
 * asistente (nodo Búsqueda, 10 por defecto) y permisos iguales a editar la propiedad.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let reader: Client

const photos = (n: number) => Array.from({ length: n }, (_, i) => `/media/prop/${i + 1}.jpg`)
const VIDEO = '/media/prop/recorrido.mp4'
const base = {
  title: `Apto demo ${uniq()}`,
  propertyType: 'apartment',
  operationType: 'sale',
  price: 431_290_000,
  city: 'Chía',
  state: 'Cundinamarca',
}

async function invite(role: 'agent' | 'read_only') {
  const email = `${role}-${uniq()}@${TEST_DOMAIN}`
  await A.client.post<UserInviteResult>('/v1/users/invite', { email, fullName: role, role })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Usuario123ok',
  })
  const c = new Client(t.app)
  await c.signIn(email, 'Usuario123ok')
  return c
}

/** El admin cambia el tope en el asistente y publica (aplica en la siguiente petición). */
async function publishMax(max: number) {
  const st = (await A.client.get<AssistantState>('/v1/assistant')).body.data
  const saved = await A.client.patch<AssistantState>('/v1/assistant/draft/nodes/search', {
    expectedRevision: st.draftRevision,
    values: { assistant_media_max: max },
  })
  expect(saved.status).toBe(200)
  const pub = await A.client.post<AssistantState>('/v1/assistant/publish', {
    expectedRevision: saved.body.data.draftRevision,
    note: `Tope de fotos ${max}`,
  })
  expect(pub.status).toBe(200)
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Fotos asistente A ${uniq()}`)
  B = await registerTenant(t.app, `Fotos asistente B ${uniq()}`)
  agent = await invite('agent')
  reader = await invite('read_only')
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('selección de fotos para el asistente', () => {
  let id: string

  it('crear con selección: se guarda en el orden elegido', async () => {
    const res = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      images: photos(6),
      videos: [VIDEO],
      assistantMedia: ['/media/prop/3.jpg', VIDEO, '/media/prop/1.jpg'],
    })
    expect(res.status).toBe(201)
    const p = propertyDetailSchema.parse(res.body.data)
    expect(p.assistantMedia).toEqual(['/media/prop/3.jpg', VIDEO, '/media/prop/1.jpg'])
    id = p.id
  })

  it('reordenar y quitar con PATCH (solo la selección)', async () => {
    const res = await A.client.patch<PropertyDetail>(`/v1/properties/${id}`, {
      assistantMedia: ['/media/prop/1.jpg', '/media/prop/3.jpg'],
    })
    expect(res.status).toBe(200)
    expect(res.body.data.assistantMedia).toEqual(['/media/prop/1.jpg', '/media/prop/3.jpg'])
    const got = await A.client.get<PropertyDetail>(`/v1/properties/${id}`)
    expect(got.body.data.assistantMedia).toEqual(['/media/prop/1.jpg', '/media/prop/3.jpg'])
  })

  it('borrar una foto de la propiedad la saca de la selección', async () => {
    const res = await A.client.patch<PropertyDetail>(`/v1/properties/${id}`, {
      images: photos(6).filter((u) => u !== '/media/prop/1.jpg'),
    })
    expect(res.status).toBe(200)
    expect(res.body.data.assistantMedia).toEqual(['/media/prop/3.jpg'])
    // También desde la base (cualquier camino): el trigger la mantiene como subconjunto.
    await t.admin`update public.properties set images = ${photos(2)} where id = ${id}`
    const got = await A.client.get<PropertyDetail>(`/v1/properties/${id}`)
    expect(got.body.data.assistantMedia).toEqual([])
  })

  it('lo que no es de la propiedad y lo repetido no entran', async () => {
    const res = await A.client.patch<PropertyDetail>(`/v1/properties/${id}`, {
      assistantMedia: ['/media/otra/foto.jpg', '/media/prop/2.jpg'],
    })
    expect(res.status).toBe(200)
    expect(res.body.data.assistantMedia).toEqual(['/media/prop/2.jpg'])
    const dup = await A.client.patch(`/v1/properties/${id}`, {
      assistantMedia: ['/media/prop/2.jpg', '/media/prop/2.jpg'],
    })
    expect(dup.status).toBe(400)
  })

  it('tope por defecto 10 y editable en el asistente (sin desplegar)', async () => {
    await t.admin`update public.properties set images = ${photos(12)} where id = ${id}`
    const limit = await A.client.get<PropertyAssistantMediaLimit>(
      '/v1/properties/assistant-media-limit',
    )
    expect(limit.body.data).toEqual({ max: 10, perReply: 3 })
    expect(
      (await A.client.patch(`/v1/properties/${id}`, { assistantMedia: photos(10) })).status,
    ).toBe(200)
    const over = await A.client.patch<unknown>(`/v1/properties/${id}`, {
      assistantMedia: photos(11),
    })
    expect(over.status).toBe(400)
    expect(JSON.stringify(over.body)).toContain('hasta 10')

    await publishMax(3)
    expect(
      (await reader.get<PropertyAssistantMediaLimit>('/v1/properties/assistant-media-limit')).body
        .data,
    ).toEqual({ max: 3, perReply: 3 })
    expect(
      (await A.client.patch(`/v1/properties/${id}`, { assistantMedia: photos(4) })).status,
    ).toBe(400)
    expect(
      (await A.client.patch(`/v1/properties/${id}`, { assistantMedia: photos(3) })).status,
    ).toBe(200)
  })

  it('cambiar solo la selección no pide sincronizar con Wasi/Notion (el resto sí)', async () => {
    await t.admin`insert into public.integration_settings (tenant_id, kind, enabled, config, secrets_encrypted)
      values (${A.tenantId}, 'wasi', true, '{"sync_enabled": "true"}'::jsonb, 'cifrado')
      on conflict (tenant_id, kind) do update set enabled = true`
    const syncs = async () => {
      const [row] = await t.admin<{ n: number }[]>`
        select count(*)::int as n from public.outbox_events
        where tenant_id = ${A.tenantId} and type = 'external_sync.requested'
          and payload->>'entityId' = ${id}`
      return row?.n ?? 0
    }
    try {
      const before = await syncs()
      await A.client.patch(`/v1/properties/${id}`, { assistantMedia: ['/media/prop/2.jpg'] })
      expect(await syncs()).toBe(before)
      await A.client.patch(`/v1/properties/${id}`, { title: `${base.title} (editado)` })
      expect(await syncs()).toBe(before + 1)
    } finally {
      await t.admin`delete from public.integration_settings where tenant_id = ${A.tenantId}`
    }
  })

  it('permisos: el asesor la edita; solo lectura no (403); otra inmobiliaria = 404', async () => {
    const byAgent = await agent.patch<PropertyDetail>(`/v1/properties/${id}`, {
      assistantMedia: ['/media/prop/1.jpg'],
    })
    expect(byAgent.status).toBe(200)
    expect(byAgent.body.data.assistantMedia).toEqual(['/media/prop/1.jpg'])
    const byReader = await reader.patch(`/v1/properties/${id}`, { assistantMedia: [] })
    expect(byReader.status).toBe(403)
    expect(
      (await reader.get<PropertyDetail>(`/v1/properties/${id}`)).body.data.assistantMedia,
    ).toEqual(['/media/prop/1.jpg'])
    const other = await B.client.patch(`/v1/properties/${id}`, { assistantMedia: [] })
    expect(other.status).toBe(404)
    expect((await B.client.get(`/v1/properties/${id}`)).status).toBe(404)
  })

  it('la copia de una propiedad conserva la selección', async () => {
    const copy = await A.client.post<PropertyDetail>(`/v1/properties/${id}/duplicate`, {})
    expect(copy.status).toBe(201)
    expect(copy.body.data.assistantMedia).toEqual(['/media/prop/1.jpg'])
  })
})
