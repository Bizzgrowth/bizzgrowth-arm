import { randomUUID } from 'node:crypto'
import { approximateCell } from '@inmobiliaria/contracts/geo-public'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  fakeFetch,
  jsonResponse,
  type RecordedRequest,
  type TestApp,
} from '../../../src/integrations/testing'
import { approximateCoordinates } from '../../../src/integrations/wasi/client'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Wasi y Notion de punta a punta con proveedores SIMULADOS (sin red): cambio en el panel
 * → outbox → trabajo `external-sync` → llamadas a Wasi/Notion → enlaces externos.
 */

const WASI_TOKEN = 'wasi-token-muy-secreto'
const NOTION_TOKEN = 'secret_notion_token_t48'
const OWNER = { name: 'Dueña Reservada', phone: '+573009998877', email: 'duena@privado.test' }
const PROVIDER_LEAK = 'RESPUESTA-CRUDA-DEL-PROVEEDOR'

let wasiMode: 'ok' | 'unauthorized' = 'ok'
let wasiSeq = 500
const notionPages = new Map<string, Record<string, unknown>>()

const http = fakeFetch(
  (r) => {
    if (!r.url.startsWith('https://api.wasi.co/v1/')) return null
    if (wasiMode === 'unauthorized') {
      return jsonResponse({ status: 'error', message: `${PROVIDER_LEAK} ${WASI_TOKEN}` }, 401)
    }
    if (r.url.includes('/property/add')) {
      wasiSeq += 1
      return jsonResponse({ status: 'success', id_property: wasiSeq })
    }
    if (r.url.includes('/property/update/') || r.url.includes('/property/upload-image/')) {
      return jsonResponse({ status: 'success' })
    }
    return null
  },
  (r) => {
    if (!r.url.startsWith('https://api.notion.com/v1/pages')) return null
    if (r.method === 'POST') {
      const id = randomUUID()
      notionPages.set(id, r.json as Record<string, unknown>)
      return jsonResponse({ object: 'page', id, url: `https://www.notion.so/${id}` })
    }
    const id = r.url.split('/pages/')[1]?.split('?')[0] ?? ''
    return jsonResponse({ object: 'page', id })
  },
)

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let admin: Client
let ownerId: string
let published: string
let cali: string
let photoUrl: string

const wasiCalls = (path: string) => http.calls.filter((c) => c.url.includes(path))
const form = (c: RecordedRequest) => new URLSearchParams(c.body)

async function pump() {
  // El despachador toma lo vencido según el reloj de la app (fijo en pruebas).
  t.clock.set(new Date(Date.now() + 1000))
  await dispatchOutbox(t.deps, { limit: 100 })
  await t.queue.runAll((n) => n === JOB_NAMES.externalSync)
}

async function refOf(entityId: string, provider: 'wasi' | 'notion') {
  const [row] = await t.admin<
    { status: string; external_id: string | null; last_error: string | null }[]
  >`select status, external_id, last_error from public.external_sync_refs
    where entity_id = ${entityId} and provider = ${provider}`
  return row
}

async function syncEvents(tenantId: string) {
  const [row] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.outbox_events
    where tenant_id = ${tenantId} and type = 'external_sync.requested'`
  return row?.n ?? 0
}

beforeAll(async () => {
  t = await buildTestApp({ fetch: http.fetch })
  A = await registerTenant(t.app)
  B = await registerTenant(t.app)
  admin = A.client
  for (const tenant of [A, B]) {
    await t.admin`update public.tenants set public_settings = ${t.admin.json({
      show_prices: true,
      whatsapp_contact: '+573005550101',
    })} where id = ${tenant.tenantId}`
  }
  const [o] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, email)
    values (${A.tenantId}, ${OWNER.name}, ${OWNER.phone}, ${OWNER.email}) returning id`
  ownerId = o?.id ?? ''
  published = randomUUID()
  cali = randomUUID()
  const key = `${A.tenantId}/properties/${published}/foto-1.jpg`
  photoUrl = t.deps.storage.urlFor(key)
  // JPEG mínimo (cabecera válida): se sube tal cual a Wasi.
  await t.deps.storage.put(key, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 'image/jpeg')
  const webp = `${A.tenantId}/properties/${published}/foto-2.webp`
  await t.deps.storage.put(webp, new Uint8Array([0x52, 0x49, 0x46, 0x46]), 'image/webp')
  await t.admin`
    insert into public.properties
      (id, tenant_id, title, description, property_type, operation_type, is_for_sale, price,
       city, state, zone, address, latitude, longitude, location_precision, bedrooms, images,
       status, owner_id)
    values
      (${published}, ${A.tenantId}, 'Apto Laureles', 'Luminoso', 'apartment', 'sale', true,
       400000000, 'Medellín', 'Antioquia', 'Laureles', 'Calle reservada 1 #2-3', 6.245, -75.59,
       'approximate', 3, ${[photoUrl, t.deps.storage.urlFor(webp)]}, 'active', ${ownerId}),
      (${cali}, ${A.tenantId}, 'Casa en Cali', null, 'house', 'sale', true, 300000000,
       'Cali', 'Valle', null, null, null, null, 'approximate', 2, ${[photoUrl]}, 'active', null)`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  wasiMode = 'ok'
})

describe('sin integración', () => {
  it('editar no deja nada en el outbox ni encola trabajos', async () => {
    const r = await admin.patch(`/v1/properties/${published}`, { bedrooms: 3 })
    expect(r.status).toBe(200)
    expect(await syncEvents(A.tenantId)).toBe(0)
    expect(t.queue.pending.some((j) => j.name === JOB_NAMES.externalSync)).toBe(false)
    const st = await admin.get<{ items: { provider: string; configured: boolean }[] }>(
      `/v1/integrations/sync/properties/${published}`,
    )
    expect(st.body.data.items.map((i) => i.configured)).toEqual([false, false])
    expect((await admin.post(`/v1/integrations/sync/properties/${published}`)).status).toBe(409)
  })
})

describe('con Wasi y Notion configurados', () => {
  beforeAll(async () => {
    const wasi = await admin.call('PUT', '/v1/integrations/wasi', {
      json: {
        enabled: true,
        config: {
          id_company: '777',
          sync_enabled: true,
          default_city: 'Medellin',
          defaults: { id_country: 1, id_region: 2, id_city: 3, id_currency: 4 },
        },
        secrets: { token: WASI_TOKEN },
      },
    })
    expect(wasi.status).toBe(200)
    const notion = await admin.call('PUT', '/v1/integrations/notion', {
      json: {
        enabled: true,
        config: {
          database_id: 'db-propiedades-0001',
          owners_database_id: 'db-propietarios-0001',
          sync_enabled: true,
        },
        secrets: { token: NOTION_TOKEN },
      },
    })
    expect(notion.status).toBe(200)
  })

  it('al editar: publica en Wasi (pin aproximado, foto JPEG, sin datos del dueño) y registra en Notion', async () => {
    const r = await admin.patch(`/v1/properties/${published}`, { title: 'Apto Laureles luminoso' })
    expect(r.status).toBe(200)
    expect(await syncEvents(A.tenantId)).toBe(1)
    await pump()

    const [add] = wasiCalls('/property/add')
    expect(add).toBeDefined()
    const f = form(add as RecordedRequest)
    expect(f.get('title')).toBe('Apto Laureles luminoso')
    expect(f.get('id_publish_on_map')).toBe('2')
    expect(f.get('id_property_type')).toBe('2')
    expect(f.get('id_city')).toBe('3')
    expect(f.get('sale_price')).toBe('400000000')
    expect(f.get('address')).toBeNull()
    // SEC-36: la vista entrega el centro de la celda pública (nunca el punto exacto) y Wasi
    // recibe ese centro desplazado: el pin no se puede derivar del punto exacto.
    const cell = approximateCell(6.245, -75.59)
    const pin = approximateCoordinates(cell.latitude, cell.longitude, published)
    expect([f.get('latitude'), f.get('longitude')]).toEqual([pin.latitude, pin.longitude])
    expect(f.get('latitude')).not.toBe(approximateCoordinates(6.245, -75.59, published).latitude)
    // Una sola foto subida: la JPEG (la WebP no tiene versión JPEG sin el servicio de IA).
    expect(wasiCalls('/property/upload-image/501')).toHaveLength(1)
    const toWasi = JSON.stringify(http.calls.filter((c) => c.url.includes('wasi.co')))
    for (const v of Object.values(OWNER)) expect(toWasi).not.toContain(v)

    expect(await refOf(published, 'wasi')).toMatchObject({ status: 'synced', external_id: '501' })
    const owner = await refOf(ownerId, 'notion')
    expect(owner?.status).toBe('synced')
    const prop = await refOf(published, 'notion')
    expect(prop?.status).toBe('synced')
    const body = notionPages.get(prop?.external_id ?? '') as {
      parent: { database_id: string }
      properties: Record<string, { relation?: { id: string }[] }>
    }
    expect(body.parent.database_id).toBe('db-propiedades-0001')
    expect(body.properties.Propietario?.relation?.[0]?.id).toBe(owner?.external_id)
    const ownerBody = notionPages.get(owner?.external_id ?? '') as {
      parent: { database_id: string }
    }
    expect(ownerBody.parent.database_id).toBe('db-propietarios-0001')
  })

  it('sin cambios no se reenvía; un dato de catálogo faltante deja la propiedad en error', async () => {
    const before = http.calls.length
    // Guardar sin cambiar nada: hay evento y trabajo, pero la huella coincide → sin llamadas.
    await admin.patch(`/v1/properties/${published}`, { bedrooms: 3 })
    await pump()
    expect(http.calls.length).toBe(before)
    expect(await refOf(published, 'wasi')).toMatchObject({ status: 'synced' })

    await admin.patch(`/v1/properties/${cali}`, { bedrooms: 3 })
    await pump()
    const ref = await refOf(cali, 'wasi')
    expect(ref?.status).toBe('error')
    expect(ref?.last_error).toContain('Falta la ciudad «Cali»')
    expect(wasiCalls('/property/add')).toHaveLength(1)
    // Notion es la base interna: la registra igual.
    expect((await refOf(cali, 'notion'))?.status).toBe('synced')
  })

  it('el estado por propiedad y el resumen solo para su inmobiliaria (ajena = mismo 404)', async () => {
    const st = await admin.get<{
      items: { provider: string; status: string | null; configured: boolean }[]
    }>(`/v1/integrations/sync/properties/${published}`)
    expect(st.status).toBe(200)
    expect(st.body.data.items).toMatchObject([
      { provider: 'wasi', status: 'synced', configured: true },
      { provider: 'notion', status: 'synced', configured: true },
    ])
    const foreign = await B.client.get(`/v1/integrations/sync/properties/${published}`)
    const missing = await B.client.get(`/v1/integrations/sync/properties/${randomUUID()}`)
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(missing.body)
    expect((await B.client.post(`/v1/integrations/sync/properties/${published}`)).status).toBe(404)

    const sum = await admin.get<{ counts: Record<string, number>; autoSync: boolean }>(
      '/v1/integrations/wasi/sync',
    )
    expect(sum.body.data).toMatchObject({ autoSync: true, counts: { synced: 1, error: 1 } })
    expect((await admin.get('/v1/integrations/stripe/sync')).status).toBe(400)
    // B no tiene integraciones: no puede "publicar todo".
    expect((await B.client.post('/v1/integrations/wasi/sync')).status).toBe(409)
  })

  it('un error del proveedor se guarda con un motivo propio (sin respuesta cruda ni token)', async () => {
    wasiMode = 'unauthorized'
    await admin.patch(`/v1/properties/${published}`, { bedrooms: 4 })
    await pump()
    const ref = await refOf(published, 'wasi')
    expect(ref?.status).toBe('error')
    expect(ref?.last_error).toContain('credenciales')
    expect(ref?.last_error).not.toContain(PROVIDER_LEAK)
    expect(ref?.last_error).not.toContain(WASI_TOKEN)
    wasiMode = 'ok'
    const again = await admin.post<{ queued: number }>(
      `/v1/integrations/sync/properties/${published}`,
    )
    expect(again.status).toBe(202)
    await t.queue.runAll((n) => n === JOB_NAMES.externalSync)
    expect((await refOf(published, 'wasi'))?.status).toBe('synced')
  })

  it('al desactivarla se retira de Wasi (Inactivo) y Notion la actualiza', async () => {
    await admin.patch(`/v1/properties/${published}`, { status: 'inactive' })
    await pump()
    const update = wasiCalls('/property/update/501').at(-1) as RecordedRequest
    expect(form(update).get('id_status_on_page')).toBe('2')
    expect((await refOf(published, 'wasi'))?.status).toBe('removed')
    const patches = http.calls.filter((c) => c.method === 'PATCH' && c.url.includes('/v1/pages/'))
    expect(JSON.stringify(patches.at(-1)?.json)).toContain('Inactiva')

    // Volver a activarla la reactiva en Wasi (misma ficha, sin volver a subir la foto).
    const uploads = wasiCalls('/property/upload-image/501').length
    await admin.patch(`/v1/properties/${published}`, { status: 'active' })
    await pump()
    const again = wasiCalls('/property/update/501').at(-1) as RecordedRequest
    expect(form(again).get('id_status_on_page')).toBe('1')
    expect(wasiCalls('/property/add')).toHaveLength(1)
    expect(wasiCalls('/property/upload-image/501')).toHaveLength(uploads)
    expect((await refOf(published, 'wasi'))?.status).toBe('synced')
  })

  it('cambiar al propietario actualiza su página; borrar la propiedad la archiva en Notion', async () => {
    await admin.patch(`/v1/owners/${ownerId}`, { name: 'Dueña Renombrada' })
    await pump()
    const owner = await refOf(ownerId, 'notion')
    const ownerPatch = http.calls.filter((c) => c.url.includes(`/v1/pages/${owner?.external_id}`))
    expect(JSON.stringify(ownerPatch.at(-1)?.json)).toContain('Dueña Renombrada')

    expect((await admin.del(`/v1/properties/${published}`)).status).toBe(200)
    await pump()
    const prop = await refOf(published, 'notion')
    expect(prop?.status).toBe('removed')
    const archive = http.calls
      .filter((c) => c.url.includes(`/v1/pages/${prop?.external_id}`))
      .at(-1)
    expect(archive?.json).toMatchObject({ in_trash: true })
  })

  it('"Publicar todo" encola cada propiedad de la inmobiliaria para ese proveedor', async () => {
    t.queue.clear()
    const r = await admin.post<{ queued: number }>('/v1/integrations/notion/sync')
    expect(r.status).toBe(202)
    const [n] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.properties where tenant_id = ${A.tenantId}`
    expect(r.body.data.queued).toBe(n?.n)
    const jobs = t.queue.pending.filter((j) => j.name === JOB_NAMES.externalSync)
    expect(jobs).toHaveLength(n?.n ?? -1)
    expect(jobs.every((j) => JSON.stringify(j.data.providers) === '["notion"]')).toBe(true)
    t.queue.clear()
  })

  it('con la sincronización automática apagada, editar no encola nada', async () => {
    const before = await syncEvents(A.tenantId)
    const cfg = await admin.get<{ config: Record<string, unknown> }>('/v1/integrations/wasi')
    await admin.call('PUT', '/v1/integrations/wasi', {
      json: { config: { ...cfg.body.data.config, sync_enabled: false } },
    })
    const ncfg = await admin.get<{ config: Record<string, unknown> }>('/v1/integrations/notion')
    await admin.call('PUT', '/v1/integrations/notion', {
      json: { config: { ...ncfg.body.data.config, sync_enabled: false } },
    })
    await admin.patch(`/v1/properties/${cali}`, { bedrooms: 5 })
    expect(await syncEvents(A.tenantId)).toBe(before)
  })
})
