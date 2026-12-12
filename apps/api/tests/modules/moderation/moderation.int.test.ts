import type {
  ModerationAlertCount,
  ModerationPropertyDetail,
  ModerationPropertySummary,
  Paginated,
  PlatformOverview,
  PortalPropertyPage,
  PropertyDetail,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import type { ListingModerationResult } from '../../../src/integrations/ai/client'
import { createMemoryQueue, type MemoryQueue } from '../../../src/integrations/runtime'
import { propertyStatuses } from '../../../src/modules/messaging/property-availability'
import { runAiTextReview } from '../../../src/modules/moderation/service'
import { urls } from '../../support/db/helpers'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { platformAdminClient } from '../../support/platform-admin'

/*
 * Moderación POSTERIOR de propiedades (nadie debe
 * aceptar antes de publicar) de punta a punta contra PostgreSQL real, con 2 inmobiliarias:
 *  - Toda propiedad activa se publica AL INSTANTE (portal y asistente): inmobiliaria nueva
 *    incluida, y también con un precio absurdo (450): queda una ALERTA con motivo y qué hacer.
 *  - Corregir el dato limpia la alerta sola (re-evaluación al editar).
 *  - Plataforma: alertas sin revisar (lista + contador barato), marcar revisadas, ocultar a
 *    mano con motivo (sale del portal y del asistente; la inmobiliaria lo ve) y volver a mostrar.
 *  - La inmobiliaria no quita una ocultación ni marca alertas revisadas (ni por SQL como
 *    app_user); editar una oculta la devuelve a la lista de la plataforma.
 *  - Texto obsceno: 422 sin guardar (lo único que no se guarda). IA: solo alerta.
 * Multimedia: moderation-media.int.test.ts.
 */

let t: IntApp
let owner: ReturnType<typeof createSqlClient>
let A: Awaited<ReturnType<typeof registerTenant>> // inmobiliaria recién registrada
let B: Awaited<ReturnType<typeof registerTenant>>
let platform: Client
let queue: MemoryQueue
const MARK = `mod${uniq()}`

const base = {
  title: `${MARK} Apartamento con balcón`,
  description: 'Apartamento iluminado con cocina integral y parqueadero cubierto.',
  propertyType: 'apartment',
  operationType: 'sale',
  price: 420_000_000,
  city: 'Medellín',
  state: 'Antioquia',
  bedrooms: 3,
  bathrooms: 2,
  builtArea: 82,
  totalArea: 85,
  images: ['/media/seed/apartamento-sala-01.webp'],
  status: 'active',
}

const createProp = (c: Client, extra: Record<string, unknown> = {}) =>
  c.post<PropertyDetail>('/v1/properties', { ...base, ...extra })

async function portalTitles(): Promise<string[]> {
  const res = await t.app.request(`/public/portal/properties?search=${MARK}&pageSize=48`)
  const body = (await res.json()) as { data: PortalPropertyPage }
  return body.data.items.map((p) => p.title)
}

/** Lo que ofrecería el asistente (misma función SQL que usa la búsqueda del bot). */
async function botTitles(tenantId: string): Promise<string[]> {
  const rows = await t.admin<{ title: string }[]>`
    select title from public.search_properties_flexible(${tenantId}::uuid, null, null, null, null,
      null, null, null, 50, 0)`
  return rows.map((r) => r.title)
}

const rowOf = async (id: string) => {
  const [r] = await t.admin<
    { moderation_status: string; moderation_reason: string | null; alert_status: string | null }[]
  >`select moderation_status, moderation_reason, alert_status from public.properties where id = ${id}`
  return r
}

const openAlerts = async () =>
  (
    await platform.get<Paginated<ModerationPropertySummary>>(
      `/platform/moderation/properties?view=open&q=${MARK}&pageSize=50`,
    )
  ).body.data.items

/** SQL directo como la inmobiliaria (app_user con su contexto de RLS). */
async function asTenant(
  tenant: typeof A,
  fn: (sql: ReturnType<typeof createSqlClient>) => unknown,
) {
  const app = createSqlClient(urls().app, { max: 1 })
  try {
    await app.begin(async (sql) => {
      await sql`select set_config('app.tenant_id', ${tenant.tenantId}, true),
        set_config('app.user_id', ${tenant.userId}, true), set_config('app.role', 'admin', true)`
      await fn(sql as unknown as ReturnType<typeof createSqlClient>)
    })
  } finally {
    await app.end({ timeout: 5 })
  }
}

beforeAll(async () => {
  t = await buildIntApp({ BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN })
  queue = createMemoryQueue({ autoRun: false })
  t.deps.integrations.queue = queue
  owner = createSqlClient(urls().owner, { max: 1 })
  A = await registerTenant(t.app, `Moderación Nueva ${uniq()}`)
  B = await registerTenant(t.app, `Moderación Otra ${uniq()}`)
  platform = await platformAdminClient(t, owner, `Moderación Plataforma ${uniq()}`)
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('texto obsceno: lo único que no se guarda', () => {
  it.each([
    `${MARK} Apartamento porno`,
    `${MARK} Apto con chicas prepago`,
    `${MARK} p.u.t.a.s en el edificio`,
  ])('422 CONTENT_NOT_ALLOWED sin guardar: %s', async (title) => {
    const res = await createProp(B.client, { title })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('CONTENT_NOT_ALLOWED')
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: ['title'] })])
    const [{ n } = { n: -1 }] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.properties where title = ${title}`
    expect(n).toBe(0)
  })
})

describe('se publica al instante; el filtro solo avisa', () => {
  let absurdId = ''

  it('inmobiliaria nueva: sus primeras publicaciones salen ya en el portal y el asistente', async () => {
    for (const n of [1, 2, 3, 4]) {
      const res = await createProp(A.client, { title: `${MARK} Nueva ${n}` })
      expect(res.status).toBe(201)
      expect(res.body.data.moderation).toMatchObject({ status: 'approved', reason: null })
    }
    const portal = await portalTitles()
    const bot = await botTitles(A.tenantId)
    for (const n of [1, 2, 3, 4]) {
      expect(portal).toContain(`${MARK} Nueva ${n}`)
      expect(bot).toContain(`${MARK} Nueva ${n}`)
    }
  })

  it('precio absurdo (450): publicada igual, con alerta en lenguaje simple y qué hacer', async () => {
    const res = await createProp(A.client, { title: `${MARK} Precio absurdo`, price: 450 })
    expect(res.status).toBe(201)
    absurdId = res.body.data.id
    expect(res.body.data.moderation?.status).toBe('approved')
    expect(res.body.data.moderation?.flags).toEqual([
      expect.objectContaining({
        code: 'price_too_low',
        severity: 'warning',
        field: 'price',
        message: 'El precio de venta parece muy bajo (450). Si es un error, corrígelo.',
      }),
    ])
    expect(await portalTitles()).toContain(`${MARK} Precio absurdo`)
    expect(await botTitles(A.tenantId)).toContain(`${MARK} Precio absurdo`)
    expect((await rowOf(absurdId))?.alert_status).toBe('open')
    // La inmobiliaria ve la alerta en su ficha y en la lista (tarjeta).
    const list = await A.client.get<Paginated<PropertyDetail>>(
      `/v1/properties?search=${encodeURIComponent('Precio absurdo')}&pageSize=10`,
    )
    const item = list.body.data.items.find((p) => p.id === absurdId)
    expect(item?.moderation?.flags.map((f) => f.code)).toEqual(['price_too_low'])
  })

  it('la plataforma la ve en «alertas sin revisar» y el contador la cuenta', async () => {
    const items = await openAlerts()
    const item = items.find((i) => i.id === absurdId)
    expect(item).toMatchObject({ alertStatus: 'open', tenant: { id: A.tenantId } })
    expect(items.map((i) => i.title)).not.toContain(`${MARK} Nueva 1`)
    const count = await platform.get<ModerationAlertCount>('/platform/moderation/alerts/count')
    expect(count.status).toBe(200)
    expect(count.body.data.properties).toBeGreaterThanOrEqual(1)
    expect(count.body.data.total).toBe(count.body.data.properties + count.body.data.media)
    const overview = await platform.get<PlatformOverview>('/platform/overview')
    expect(overview.body.data.moderation?.pendingProperties).toBe(count.body.data.properties)
  })

  it('corregir el precio limpia la alerta sola (ficha y plataforma)', async () => {
    const res = await A.client.patch<PropertyDetail>(`/v1/properties/${absurdId}`, {
      price: 450_000_000,
    })
    expect(res.status).toBe(200)
    expect(res.body.data.moderation?.flags).toEqual([])
    expect((await rowOf(absurdId))?.alert_status).toBeNull()
    expect((await openAlerts()).map((i) => i.id)).not.toContain(absurdId)
    // Volver a equivocarse abre una alerta nueva.
    await A.client.patch(`/v1/properties/${absurdId}`, { price: 500 })
    expect((await rowOf(absurdId))?.alert_status).toBe('open')
  })

  it('marcar revisada: sale de la lista; el mismo dato no la reabre, uno nuevo sí', async () => {
    const res = await platform.post<ModerationPropertyDetail>(
      `/platform/moderation/properties/${absurdId}/decision`,
      { decision: 'reviewed' },
    )
    expect(res.status).toBe(200)
    expect(res.body.data.alertStatus).toBe('reviewed')
    expect(res.body.data.moderation.status).toBe('approved')
    expect((await openAlerts()).map((i) => i.id)).not.toContain(absurdId)
    const again = await platform.post(`/platform/moderation/properties/${absurdId}/decision`, {
      decision: 'reviewed',
    })
    expect(again.status).toBe(409)
    // Editar otra cosa (mismas alertas) no la reabre; un hallazgo nuevo sí.
    await A.client.patch(`/v1/properties/${absurdId}`, { description: 'Con vista a la montaña.' })
    expect((await rowOf(absurdId))?.alert_status).toBe('reviewed')
    await A.client.patch(`/v1/properties/${absurdId}`, { yearBuilt: 2090 })
    expect((await rowOf(absurdId))?.alert_status).toBe('open')
    const [audit] = await t.admin<{ actor_type: string }[]>`
      select actor_type from public.audit_log
       where entity_id = ${absurdId} and action = 'property.moderation_reviewed'`
    expect(audit?.actor_type).toBe('platform')
  })
})

describe('ocultación manual de la plataforma', () => {
  let id = ''
  const reason = 'Las fotos no corresponden al inmueble anunciado'

  it('ocultar exige motivo; sale del portal, del catálogo y del asistente; la inmobiliaria ve el motivo', async () => {
    const created = await createProp(B.client, { title: `${MARK} Para ocultar` })
    id = created.body.data.id
    expect(await portalTitles()).toContain(`${MARK} Para ocultar`)
    const noReason = await platform.post(`/platform/moderation/properties/${id}/decision`, {
      decision: 'hide',
    })
    expect(noReason.status).toBe(400)
    const hidden = await platform.post<ModerationPropertyDetail>(
      `/platform/moderation/properties/${id}/decision`,
      { decision: 'hide', reason },
    )
    expect(hidden.status).toBe(200)
    expect(hidden.body.data.moderation).toMatchObject({ status: 'hidden', reason })
    expect(await portalTitles()).not.toContain(`${MARK} Para ocultar`)
    expect(await botTitles(B.tenantId)).not.toContain(`${MARK} Para ocultar`)
    const [view] = await t.su<{ n: number }[]>`
      select count(*)::int as n from public.public_catalog_properties where id = ${id}`
    expect(view?.n).toBe(0)
    // El asistente la ve como no disponible (no agenda ni reenvía fotos).
    const statuses = await t.deps.data.withSystem((tx) => propertyStatuses(tx, B.tenantId, [id]))
    expect(statuses.get(id)).toBe('hidden')
    const panel = await B.client.get<PropertyDetail>(`/v1/properties/${id}`)
    expect(panel.body.data.moderation).toMatchObject({ status: 'hidden', reason })
    const [audit] = await t.admin<{ actor_type: string; diff: { reason: string } }[]>`
      select actor_type, diff from public.audit_log
       where entity_id = ${id} and action = 'property.moderation_hidden'`
    expect(audit).toMatchObject({ actor_type: 'platform', diff: { reason } })
    const list = await platform.get<Paginated<ModerationPropertySummary>>(
      `/platform/moderation/properties?view=hidden&q=${MARK}`,
    )
    expect(list.body.data.items.map((i) => i.id)).toContain(id)
  })

  it('la inmobiliaria no la vuelve a mostrar ni marca alertas revisadas (API ni SQL como app_user)', async () => {
    await B.client.patch(`/v1/properties/${id}`, {
      moderation: { status: 'approved' },
      moderationStatus: 'approved',
    })
    expect((await rowOf(id))?.moderation_status).toBe('hidden')
    const absurd = await createProp(B.client, { title: `${MARK} SQL alerta`, price: 300 })
    const absurdId = absurd.body.data.id
    await asTenant(B, async (sql) => {
      await sql`update public.properties set moderation_status = 'approved',
        moderation_reason = null, moderated_at = now() where id = ${id}`
      await sql`update public.properties set alert_status = 'reviewed',
        alert_reviewed_at = now() where id = ${absurdId}`
      await sql`insert into public.properties (tenant_id, title, property_type, operation_type,
          price, city, state, alert_status, alert_reviewed_at)
        values (${B.tenantId}, ${`${MARK} SQL directo`}, 'house', 'sale', 300000000, 'Cali',
          'Valle', 'reviewed', now())`
    })
    expect(await rowOf(id)).toMatchObject({
      moderation_status: 'hidden',
      moderation_reason: reason,
    })
    expect((await rowOf(absurdId))?.alert_status).toBe('open')
    const [direct] = await t.admin<
      { alert_status: string | null; alert_reviewed_at: Date | null }[]
    >`
      select alert_status, alert_reviewed_at from public.properties where title = ${`${MARK} SQL directo`}`
    expect(direct).toEqual({ alert_status: 'open', alert_reviewed_at: null })
  })

  it('editar una oculta la devuelve a la lista de la plataforma (sigue oculta); duplicarla no la muestra', async () => {
    // Un cambio que no es de contenido (estado) no la devuelve; uno de contenido sí.
    await B.client.patch(`/v1/properties/${id}`, { status: 'inactive' })
    expect((await rowOf(id))?.alert_status).toBeNull()
    await B.client.patch(`/v1/properties/${id}`, {
      title: `${MARK} Para ocultar corregida`,
      status: 'active',
    })
    expect(await rowOf(id)).toMatchObject({ moderation_status: 'hidden', alert_status: 'open' })
    expect((await openAlerts()).map((i) => i.id)).toContain(id)
    const copy = await B.client.post<PropertyDetail>(`/v1/properties/${id}/duplicate`)
    expect(copy.body.data.moderation?.status).toBe('hidden')
  })

  it('volver a mostrar: regresa al portal y al asistente, auditado', async () => {
    const res = await platform.post<ModerationPropertyDetail>(
      `/platform/moderation/properties/${id}/decision`,
      { decision: 'unhide' },
    )
    expect(res.status).toBe(200)
    expect(res.body.data.moderation).toMatchObject({ status: 'approved', reason: null })
    expect(res.body.data.alertStatus).toBe('reviewed')
    expect(await portalTitles()).toContain(`${MARK} Para ocultar corregida`)
    expect(await botTitles(B.tenantId)).toContain(`${MARK} Para ocultar corregida`)
    expect(
      (
        await platform.post(`/platform/moderation/properties/${id}/decision`, {
          decision: 'unhide',
        })
      ).status,
    ).toBe(409)
    const [audit] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log
       where entity_id = ${id} and action = 'property.moderation_unhidden'`
    expect(audit?.n).toBe(1)
  })
})

describe('permisos', () => {
  it('las alertas de plataforma solo las ve el superadmin (404 genérico para la inmobiliaria)', async () => {
    for (const path of [
      '/platform/moderation/alerts/count',
      '/platform/moderation/properties',
      '/platform/moderation/media',
    ]) {
      expect((await A.client.get(path)).status, path).toBe(404)
    }
    const [p] = await t.admin<{ id: string }[]>`
      select id from public.properties where tenant_id = ${A.tenantId} limit 1`
    const decide = await A.client.post(`/platform/moderation/properties/${p?.id}/decision`, {
      decision: 'hide',
      reason: 'Intento de la inmobiliaria',
    })
    expect(decide.status).toBe(404)
  })

  it('la inmobiliaria solo ve sus propias propiedades y alertas', async () => {
    const [own] = await t.admin<{ id: string }[]>`
      select id from public.properties where tenant_id = ${A.tenantId} and alert_status = 'open' limit 1`
    expect((await B.client.get(`/v1/properties/${own?.id}`)).status).toBe(404)
    const list = await B.client.get<Paginated<PropertyDetail>>(`/v1/properties?pageSize=100`)
    expect(list.body.data.items.every((i) => i.tenantId === B.tenantId)).toBe(true)
  })
})

describe('revisión del texto con IA: solo alerta', () => {
  const fakeAi = (result: ListingModerationResult | Error) => ({
    ...t.deps.integrations.ai,
    configured: true,
    moderateListing: async () => {
      if (result instanceof Error) throw result
      return result
    },
  })
  const deps = (ai: ReturnType<typeof fakeAi>, enabled = true) => ({
    env: { MODERATION_AI_TEXT: enabled },
    logger: t.deps.logger,
    data: t.deps.data,
    integrations: { queue, ai },
  })

  it('la IA marca un anuncio engañoso → alerta con su motivo, sigue publicada; IA caída → nada', async () => {
    const created = await createProp(B.client, { title: `${MARK} IA dudosa` })
    const id = created.body.data.id
    const job = { tenantId: B.tenantId, propertyId: id }
    expect(await runAiTextReview(deps(fakeAi(new Error('sin red'))), job)).toBe('skipped')
    expect(
      await runAiTextReview(
        deps(fakeAi({ verdict: 'review', reasons: [], categories: [] }), false),
        job,
      ),
    ).toBe('skipped')
    expect((await rowOf(id))?.alert_status).toBeNull()

    const flagged = await runAiTextReview(
      deps(
        fakeAi({
          verdict: 'review',
          reasons: ['El precio no corresponde a la zona.'],
          categories: ['misleading'],
        }),
      ),
      job,
    )
    expect(flagged).toBe('flagged')
    expect(await rowOf(id)).toMatchObject({ moderation_status: 'approved', alert_status: 'open' })
    const panel = await B.client.get<PropertyDetail>(`/v1/properties/${id}`)
    expect(panel.body.data.moderation?.flags).toEqual([
      expect.objectContaining({
        source: 'ai',
        severity: 'warning',
        message: expect.stringMatching(
          /^Revisión automática: El precio no corresponde a la zona\. /,
        ),
      }),
    ])
    expect(await portalTitles()).toContain(`${MARK} IA dudosa`)
    // La IA ya no ve problema → la alerta se limpia sola.
    expect(
      await runAiTextReview(deps(fakeAi({ verdict: 'ok', reasons: [], categories: [] })), job),
    ).toBe('ok')
    expect((await rowOf(id))?.alert_status).toBeNull()
  })
})
