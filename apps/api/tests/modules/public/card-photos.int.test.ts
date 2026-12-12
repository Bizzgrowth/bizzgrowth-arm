import { randomUUID } from 'node:crypto'
import {
  CARD_GALLERY_MAX,
  CARD_PHOTO_MAX_WIDTH,
  type Paginated,
  type PortalHighlights,
  type PortalPropertyPage,
  type PropertyListItem,
  type PublicPropertyPage,
  paginatedSchema,
  portalHighlightsSchema,
  portalPropertyPageSchema,
  propertyListItemSchema,
  publicPropertyPageSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * Los listados (portal, catálogo, inicio del portal y panel) traen `galleryThumbs` = fotos
 * 2.ª–6.ª en versión liviana (≤ 960 px) para que las tarjetas pasen fotos sin bajar las completas.
 * Lo público SOLO expone fotos procesadas y aprobadas (mismo criterio que la ficha).
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
const MARK = `fotos${uniq()}`
const url: Record<string, string> = {}
const ids: Record<string, string> = {}
const EXTERNAL = 'https://example.com/heredada.jpg'

/** Registra una foto `ready` del tenant con versiones 320–2560 (y miniatura opcional). */
async function photo(
  name: string,
  opts: { moderation?: string; status?: string; thumb?: boolean } = {},
) {
  const dir = `${A.tenantId}/properties/${randomUUID()}`
  url[name] = `/media/${dir}/image.webp`
  const variants = [320, 480, 640, 960, 1280, 2560].map((w) => ({
    key: `${dir}/w${w}.webp`,
    width: w,
    height: Math.round((w * 3) / 4),
  }))
  const ready = (opts.status ?? 'ready') === 'ready'
  await t.su`insert into public.property_media
    (tenant_id, kind, status, url, storage_key, thumb_key, mime_type, size_bytes, variants,
     moderation_status)
    values (${A.tenantId}, 'image', ${opts.status ?? 'ready'}, ${url[name]},
      ${`${dir}/image.webp`}, ${opts.thumb ? `${dir}/thumb.webp` : null}, 'image/webp', 1,
      ${t.su.json(ready ? variants : [])}, ${opts.moderation ?? 'approved'})`
}

async function property(title: string, images: string[], featured = false) {
  const [row] = await t.admin<{ id: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, price, city, state, images, status,
       is_featured)
    values (${A.tenantId}, ${`${MARK} ${title}`}, 'apartment', 'sale', true, 300000000,
      'Medellín', 'Antioquia', ${images}, 'active', ${featured})
    returning id`
  if (!row) throw new Error('sin propiedad')
  ids[title] = row.id
}

const thumbDirs = (thumbs: { url: string }[]) =>
  thumbs.map((x) => x.url.slice(0, x.url.lastIndexOf('/')))
const dirOf = (name: string) => (url[name] ?? '').slice(0, (url[name] ?? '').lastIndexOf('/'))

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Fotos ${uniq()}`)
  await photo('portada')
  await photo('f1', { thumb: true })
  await photo('pendiente', { moderation: 'rejected' })
  await photo('procesando', { status: 'processing' })
  for (const n of ['f4', 'f5', 'f6', 'f7', 'f8', 'f9']) await photo(n)
  const u = (...names: string[]) => names.map((n) => url[n] as string)
  // Mezcla: heredada (sin versiones), sin aprobar y aún procesando entre las primeras 6.
  await property(
    'Mezcla',
    [...u('portada', 'f1'), EXTERNAL, ...u('pendiente', 'procesando', 'f4', 'f5', 'f6', 'f7')],
    true,
  )
  // Muchas fotos: el ciclo se corta en 6 (portada + 5).
  await property('Muchas', u('portada', 'f1', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9'), true)
  await property('Una', u('portada'), true)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

function expectLight(thumbs: { url: string; variants: { width: number }[] }[]) {
  expect(thumbs.length).toBeLessThanOrEqual(CARD_GALLERY_MAX - 1)
  for (const x of thumbs) {
    expect(x.variants.map((v) => v.width)).toEqual([320, 480, 640, 960])
    expect(x.variants.every((v) => v.width <= CARD_PHOTO_MAX_WIDTH)).toBe(true)
    // Nunca la foto completa.
    expect(x.url.endsWith('/image.webp')).toBe(false)
  }
}

describe('galleryThumbs en los listados', () => {
  it('portal: solo fotos procesadas y aprobadas, livianas y como máximo 5 extra', async () => {
    const res = await new Client(t.app).get<PortalPropertyPage>(
      `/public/portal/properties?tenant=${A.tenantSlug}&pageSize=24`,
    )
    expect(res.status).toBe(200)
    const page = portalPropertyPageSchema.parse(res.body.data)
    const byTitle = (s: string) => page.items.find((p) => p.title === `${MARK} ${s}`)
    const mezcla = byTitle('Mezcla')
    // Lo no aprobado / sin procesar ni siquiera sale en `images` (como en la ficha).
    expect(mezcla?.images).not.toContain(url.pendiente)
    expect(mezcla?.images).not.toContain(url.procesando)
    // f1 (con miniatura de respaldo), la heredada se salta (no hay versión liviana), f4, f5, f6.
    expect(thumbDirs(mezcla?.galleryThumbs ?? [])).toEqual(['f1', 'f4', 'f5', 'f6'].map(dirOf))
    expect(mezcla?.galleryThumbs[0]?.url).toBe(`${dirOf('f1')}/thumb.webp`)
    expect(mezcla?.galleryThumbs[1]?.url).toBe(`${dirOf('f4')}/w480.webp`)
    expectLight(mezcla?.galleryThumbs ?? [])

    const muchas = byTitle('Muchas')
    expect(muchas?.galleryThumbs).toHaveLength(CARD_GALLERY_MAX - 1)
    expect(thumbDirs(muchas?.galleryThumbs ?? [])).toEqual(
      ['f1', 'f4', 'f5', 'f6', 'f7'].map(dirOf),
    )
    expect(byTitle('Una')?.galleryThumbs).toEqual([])
  })

  it('catálogo de la inmobiliaria e inicio del portal traen lo mismo', async () => {
    const pub = new Client(t.app)
    const cat = await pub.get<PublicPropertyPage>(
      `/public/catalog/${A.tenantSlug}/properties?pageSize=24`,
    )
    const item = publicPropertyPageSchema
      .parse(cat.body.data)
      .items.find((p) => p.id === ids.Muchas)
    expect(item?.galleryThumbs).toHaveLength(5)
    const home = await pub.get<PortalHighlights>(`/public/portal/highlights?tenant=${A.tenantSlug}`)
    const featured = portalHighlightsSchema
      .parse(home.body.data)
      .featured.find((p) => p.id === ids.Mezcla)
    expect(thumbDirs(featured?.galleryThumbs ?? [])).toEqual(['f1', 'f4', 'f5', 'f6'].map(dirOf))
  })

  it('panel: la misma regla (sin fotos por aprobar) y la portada sigue en `media`', async () => {
    const res = await A.client.get<Paginated<PropertyListItem>>('/v1/properties?pageSize=100')
    const page = paginatedSchema(propertyListItemSchema).parse(res.body.data)
    const mezcla = page.items.find((p) => p.id === ids.Mezcla)
    // El panel ve todas sus fotos en `images`; el ciclo solo usa las primeras 6 aprobadas.
    expect(mezcla?.images).toContain(url.pendiente)
    expect(thumbDirs(mezcla?.galleryThumbs ?? [])).toEqual(['f1', 'f4'].map(dirOf))
    expectLight(mezcla?.galleryThumbs ?? [])
    expect(mezcla?.media.map((m) => m.url)).toEqual([url.portada])
    const muchas = page.items.find((p) => p.id === ids.Muchas)
    expect(muchas?.galleryThumbs).toHaveLength(5)
  })
})
