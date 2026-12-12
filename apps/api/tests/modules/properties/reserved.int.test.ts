import type {
  PortalPropertyPage,
  PropertyDetail,
  PublicProperty,
  PublicSimilar,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { loadPublicListing } from '../../../src/modules/external-sync/listing'
import { cleanupTestData, ORIGIN, registerTenant, uniq } from '../../support/int-app'

/*
 * estado «Reservada». Dos inmobiliarias: A con canal de
 * WhatsApp, B sin canal (correo). Transiciones, portal (se ve con `reserved: true`, sin
 * solicitudes; vendida/arrendada desaparecen), similares y Wasi solo con lo activo, y el aviso
 * al propietario una sola vez por reserva.
 */

const provider = fakeProvider('evolution')
const clock = testClock()
const MARK = `res${uniq()}`
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>

async function owner(tenantId: string, opts: { phone: string; email?: string; prefs?: string[] }) {
  const [o] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, email, contact_preference)
    values (${tenantId}, 'Dueña Marta', ${opts.phone}, ${opts.email ?? null},
            ${opts.prefs ?? ['whatsapp']}) returning id`
  return o?.id ?? ''
}

async function property(
  tenantId: string,
  key: string,
  opts: { status?: string; ownerId?: string | null; zone?: string } = {},
) {
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, price, city, state, zone,
       bedrooms, images, status, owner_id)
    values (${tenantId}, ${`${MARK} ${key}`}, 'apartment', 'sale', true, 400000000, 'Chía',
            'Cundinamarca', ${opts.zone ?? 'Centro'}, 3, ${`{/media/${MARK}-${key}.jpg}`},
            ${opts.status ?? 'active'}, ${opts.ownerId ?? null})
    returning id`
  return p?.id ?? ''
}

const setStatus = (
  c: Awaited<ReturnType<typeof registerTenant>>['client'],
  id: string,
  status: string,
) => c.patch<PropertyDetail>(`/v1/properties/${id}`, { status })

async function getJson<T>(path: string) {
  const res = await t.app.request(path)
  return { status: res.status, body: (await res.json()) as { data: T; error?: { code: string } } }
}

/** El outbox toma los eventos con `available_at <= now` del reloj de prueba. */
function dispatch() {
  clock.set(new Date(Date.now() + 1_000))
  return dispatchOutbox(t.deps)
}

const ownerLogs = (propertyId: string) =>
  t.admin<{ channel: string; status: string }[]>`
    select channel, status from public.notification_logs
    where related_type = 'property' and related_id = ${propertyId} order by created_at`

beforeAll(async () => {
  t = await buildTestApp({
    provider,
    clock,
    env: { BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN },
    constants: { PUBLIC_RESPONSE_CACHE_SECONDS: 0 },
  })
  A = await registerTenant(t.app, `Reservada A ${uniq()}`)
  B = await registerTenant(t.app, `Reservada B ${uniq()}`)
  await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  clock.set(new Date())
  await t.admin`update public.outbox_events set processed_at = now()
    where tenant_id in (${A.tenantId}, ${B.tenantId}) and processed_at is null`
})

describe('transiciones ', () => {
  it('Activa ↔ Reservada, Reservada → Vendida/Arrendada; a Reservada solo desde Activa', async () => {
    const pid = await property(A.tenantId, 'Transiciones')
    const toReserved = await setStatus(A.client, pid, 'reserved')
    expect(toReserved.status).toBe(200)
    expect(toReserved.body.success && toReserved.body.data.status).toBe('reserved')
    expect((await setStatus(A.client, pid, 'active')).status).toBe(200)
    expect((await setStatus(A.client, pid, 'reserved')).status).toBe(200)
    expect((await setStatus(A.client, pid, 'rented')).status).toBe(200)

    // Desde un estado no activo no se reserva (409 con el motivo para la web).
    const bad = await setStatus(A.client, pid, 'reserved')
    expect(bad.status).toBe(409)
    expect(bad.body).toMatchObject({
      success: false,
      error: { details: { reason: 'PROPERTY_STATUS_TRANSITION', from: 'rented', to: 'reserved' } },
    })
    const [row] = await t.admin<{ status: string }[]>`
      select status from public.properties where id = ${pid}`
    expect(row?.status).toBe('rented')

    // Reservada es opcional: de Activa directo a Vendida.
    const direct = await property(A.tenantId, 'Directo')
    expect((await setStatus(A.client, direct, 'sold')).status).toBe(200)

    // Otra inmobiliaria: el mismo 404 que una propiedad inexistente.
    expect((await setStatus(B.client, pid, 'active')).status).toBe(404)
  })

  it('el listado del panel filtra por `reserved`', async () => {
    const pid = await property(A.tenantId, 'Filtro panel', { status: 'reserved' })
    const res = await A.client.get<{ items: { id: string; status: string }[] }>(
      '/v1/properties?status=reserved&pageSize=100',
    )
    expect(res.status).toBe(200)
    const items = res.body.success ? res.body.data.items : []
    expect(items.map((i) => i.id)).toContain(pid)
    expect(items.every((i) => i.status === 'reserved')).toBe(true)
  })
})

describe('portal ', () => {
  it('la reservada se ve con `reserved: true`; vendida y arrendada desaparecen', async () => {
    const zone = `Zona${uniq()}`
    const reserved = await property(A.tenantId, 'Portal reservada', { status: 'reserved', zone })
    const active = await property(A.tenantId, 'Portal activa', { zone })
    const sold = await property(A.tenantId, 'Portal vendida', { status: 'sold', zone })
    const rented = await property(A.tenantId, 'Portal arrendada', { status: 'rented', zone })
    const other = await property(B.tenantId, 'Portal B reservada', { status: 'reserved', zone })

    const page = await getJson<PortalPropertyPage>(
      `/public/portal/properties?zone=${encodeURIComponent(zone)}&pageSize=24`,
    )
    expect(page.status).toBe(200)
    const byId = new Map(page.body.data.items.map((i) => [i.id, i]))
    expect(byId.get(reserved)?.reserved).toBe(true)
    expect(byId.get(active)?.reserved).toBe(false)
    expect(byId.get(other)?.reserved).toBe(true)
    expect(byId.has(sold)).toBe(false)
    expect(byId.has(rented)).toBe(false)
    expect(page.body.data.total).toBe(3)

    const detail = await getJson<PublicProperty>(
      `/public/catalog/${A.tenantSlug}/properties/${reserved}`,
    )
    expect(detail.status).toBe(200)
    expect(detail.body.data.reserved).toBe(true)
    // SEC-36 intacto: la ubicación aproximada no publica la dirección.
    expect(detail.body.data.address).toBeNull()
    expect((await getJson(`/public/catalog/${A.tenantSlug}/properties/${sold}`)).status).toBe(404)
    // Ficha de otra inmobiliaria por el slug de A: el mismo 404.
    expect((await getJson(`/public/catalog/${A.tenantSlug}/properties/${other}`)).status).toBe(404)

    // Guardados: la reservada sigue (se puede guardar), la vendida no.
    const saved = await getJson<{ items: { id: string; reserved: boolean }[] }>(
      `/public/portal/saved?ids=${reserved},${sold}`,
    )
    expect(saved.body.data.items.map((i) => [i.id, i.reserved])).toEqual([[reserved, true]])
  })

  it('los similares y Wasi solo ofrecen lo activo', async () => {
    const ref = await property(A.tenantId, 'Similar ref')
    const reserved = await property(A.tenantId, 'Similar reservada', { status: 'reserved' })
    const active = await property(A.tenantId, 'Similar activa')
    const sim = await getJson<PublicSimilar>(
      `/public/catalog/${A.tenantSlug}/properties/${ref}/similar`,
    )
    const simIds = sim.body.data.items.map((i) => i.id)
    expect(simIds).toContain(active)
    expect(simIds).not.toContain(reserved)

    expect(await loadPublicListing(t.deps, A.tenantId, reserved)).toBeNull()
    expect((await loadPublicListing(t.deps, A.tenantId, active))?.row.id).toBe(active)
  })
})

describe('aviso al propietario al reservar ', () => {
  it('WhatsApp por el canal del tenant, una sola vez por reserva', async () => {
    const oid = await owner(A.tenantId, { phone: '+573004447001' })
    const pid = await property(A.tenantId, 'Aviso dueño', { ownerId: oid })
    expect((await setStatus(A.client, pid, 'reserved')).status).toBe(200)
    expect((await dispatch()).failed).toBe(0)
    const toOwner = provider.sent.filter((s) => s.to === '+573004447001')
    expect(toOwner).toHaveLength(1)
    expect(toOwner[0]?.text).toContain(`${MARK} Aviso dueño`)
    expect(toOwner[0]?.text).toContain('reservada')
    expect(await ownerLogs(pid)).toEqual([{ channel: 'evolution_whatsapp', status: 'sent' }])

    // El mismo evento reintentado no repite el aviso.
    await t.admin`update public.outbox_events set processed_at = null, attempts = 0
      where tenant_id = ${A.tenantId} and type = 'property.deactivated'
        and payload->>'propertyId' = ${pid}`
    provider.clear()
    await dispatch()
    expect(provider.sent.filter((s) => s.to === '+573004447001')).toHaveLength(0)
  })

  it('sin canal: correo si el propietario lo tiene; «solo llamada» no recibe nada', async () => {
    const withMail = await owner(B.tenantId, {
      phone: '+573004447002',
      email: `duena-${uniq()}@example.com`,
      prefs: ['whatsapp', 'email'],
    })
    const callOnly = await owner(B.tenantId, { phone: '+573004447003', prefs: ['call'] })
    const p1 = await property(B.tenantId, 'Correo dueño', { ownerId: withMail })
    const p2 = await property(B.tenantId, 'Llamada dueño', { ownerId: callOnly })
    const before = t.outbox.length
    expect((await setStatus(B.client, p1, 'reserved')).status).toBe(200)
    expect((await setStatus(B.client, p2, 'reserved')).status).toBe(200)
    await dispatch()
    expect(provider.sent).toHaveLength(0)
    const mails = t.outbox.slice(before).filter((m) => m.subject.includes('quedó reservada'))
    expect(mails).toHaveLength(1)
    expect(mails[0]?.text).toContain(`${MARK} Correo dueño`)
    expect(await ownerLogs(p1)).toEqual([{ channel: 'email', status: 'sent' }])
    expect(await ownerLogs(p2)).toEqual([])
  })

  it('si ya no está reservada al procesar, no avisa', async () => {
    const oid = await owner(A.tenantId, { phone: '+573004447004' })
    const pid = await property(A.tenantId, 'Reserva caída', { ownerId: oid })
    await setStatus(A.client, pid, 'reserved')
    await setStatus(A.client, pid, 'active')
    await dispatch()
    expect(provider.sent.filter((s) => s.to === '+573004447004')).toHaveLength(0)
  })
})
