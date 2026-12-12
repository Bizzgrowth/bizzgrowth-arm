import {
  APPOINTMENT_STATUSES,
  type PropertyDetail,
  type PropertyListItem,
  type PropertyStats,
  propertyCreateSchema,
  propertyUpdateSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { mockGalleryThumbs } from './card-photos'
import {
  appointments,
  compare,
  errorJson,
  iso,
  mockId,
  normalize,
  notFound,
  nowIso,
  okJson,
  ownerRef,
  type PropertyRow,
  paginate,
  properties,
  propertyViews,
  TENANT_ID,
  team,
  userRef,
} from './crm-seed'
import { mediaForUrls, seedAiEditedPhoto } from './property-media'

const v1 = (path: string) => `${API_BASE}/v1${path}`

const toListItem = ({ description: _d, ...p }: PropertyRow): PropertyListItem => ({
  ...p,
  media: mediaForUrls([...p.images.slice(0, 1), ...p.videos]),
  owner: ownerRef(p.ownerId),
  galleryThumbs: mockGalleryThumbs(p.images),
  assistantShownCount: propertyViews.filter(
    (v) => v.propertyId === p.id && v.source === 'whatsapp_bot',
  ).length,
})

/**
 * Fotos elegidas para el asistente por propiedad (como el trigger de la base: solo las que
 * siguen en la propiedad, sin repetir). La primera del seed trae 3 elegidas para la demo.
 */
const assistantSelections = new Map<string, string[]>()
const firstSeed = properties[0]
if (firstSeed) assistantSelections.set(firstSeed.id, firstSeed.images.slice(1, 4))
// Su 2.ª foto está editada con IA (marca «IA» y «Versiones» en el gestor de fotos).
const aiDemo = firstSeed?.images[1]
if (aiDemo) seedAiEditedPhoto(aiDemo)

const selectionOf = (p: PropertyRow) => {
  const own = new Set([...p.images, ...p.videos])
  return [...new Set(assistantSelections.get(p.id) ?? [])].filter((u) => own.has(u))
}

const toDetail = (p: PropertyRow): PropertyDetail => ({
  ...p,
  media: mediaForUrls([...p.images, ...p.videos]),
  owner: ownerRef(p.ownerId),
  contactForVisitsUser: userRef(p.contactForVisits),
  assistantMedia: selectionOf(p),
})

function filterProperties(url: URL): PropertyRow[] {
  const q = url.searchParams
  const search = q.get('search')
  const city = q.get('city')
  const zone = q.get('zone')
  const op = q.get('operationType')
  const priceMin = q.get('priceMin')
  const priceMax = q.get('priceMax')
  const bedroomsMin = q.get('bedroomsMin')
  const priceOf = (p: PropertyRow) => (op === 'rent' ? (p.rentPrice ?? p.price) : p.price)
  const rows = properties.filter((p) => {
    if (q.get('propertyType') && p.propertyType !== q.get('propertyType')) return false
    if (op === 'sale' && !p.isForSale) return false
    if (op === 'rent' && !p.isForRent) return false
    if (q.get('status') && p.status !== q.get('status')) return false
    if (q.get('ownerId') && p.ownerId !== q.get('ownerId')) return false
    if (q.get('isFeatured') === 'true' && !p.isFeatured) return false
    if (city && !normalize(p.city).includes(normalize(city))) return false
    if (zone && !normalize(p.zone ?? '').includes(normalize(zone))) return false
    if (priceMin && priceOf(p) < Number(priceMin)) return false
    if (priceMax && priceOf(p) > Number(priceMax)) return false
    if (bedroomsMin && (p.bedrooms ?? 0) < Number(bedroomsMin)) return false
    if (search) {
      const hay = normalize(
        [p.title, p.description, p.zone, p.city, p.address, p.propertyCode].join(' '),
      )
      if (!hay.includes(normalize(search))) return false
    }
    return true
  })
  const sort = (q.get('sort') ?? 'createdAt') as keyof PropertyRow
  const dir = q.get('order') === 'asc' ? 1 : -1
  return rows.sort((a, b) => compare(a[sort], b[sort]) * dir || compare(a.id, b.id))
}

/** Extracción de datos de un texto libre (imitación del servicio de IA). */
function fakeExtract(text: string) {
  const t = normalize(text)
  const num = (re: RegExp) => {
    const m = t.match(re)
    return m?.[1] ? Number(m[1].replace(/\./g, '')) : null
  }
  const rent = /arriendo|arrienda|renta|alquiler/.test(t)
  const price = num(/\$\s?([\d.]{6,})/)
  const type = /casa/.test(t)
    ? 'house'
    : /lote/.test(t)
      ? 'land'
      : /oficina/.test(t)
        ? 'office'
        : /local|bodega/.test(t)
          ? 'commercial'
          : 'apartment'
  const city = [
    'Medellín',
    'Envigado',
    'Sabaneta',
    'Bogotá',
    'Cali',
    'Barranquilla',
    'Rionegro',
  ].find((c) => t.includes(normalize(c)))
  const amenities = [
    ['piscina', 'pool'],
    ['gimnasio', 'gym'],
    ['porteria', 'security'],
    ['vigilancia', 'security'],
    ['terraza', 'rooftop'],
    ['balcon', 'balcony'],
    ['ascensor', 'elevator'],
    ['mascota', 'pets_allowed'],
    ['amoblad', 'furnished'],
    ['deposito', 'storage'],
  ]
    .filter(([k]) => k && t.includes(k))
    .map(([, v]) => v as string)
  return {
    title: `${type === 'house' ? 'Casa' : type === 'land' ? 'Lote' : type === 'office' ? 'Oficina' : type === 'commercial' ? 'Local' : 'Apartamento'}${city ? ` en ${city}` : ''}`,
    description: text.slice(0, 500),
    propertyType: type,
    operationType: rent ? 'rent' : 'sale',
    price: rent ? 0 : price,
    rentPrice: rent ? price : null,
    city: city ?? null,
    state: city && ['Bogotá'].includes(city) ? 'Cundinamarca' : city ? 'Antioquia' : null,
    bedrooms: num(/(\d+)\s*(?:habitaciones|alcobas|habs?)/),
    bathrooms: num(/(\d+)\s*banos?/),
    parkingSpots: num(/(\d+)\s*parqueaderos?/),
    totalArea: num(/(\d+)\s*m2|(\d+)\s*m²/),
    stratum: num(/estrato\s*(\d)/),
    amenities: [...new Set(amenities)],
  }
}

export const propertyHandlers: HttpHandler[] = [
  // Equipo (selector de asesores). Lo comparten propiedades, leads y citas.
  http.get(v1('/users'), async ({ request }) => {
    await delay(150)
    const url = new URL(request.url)
    const search = url.searchParams.get('search')
    const role = url.searchParams.get('role')
    const rows = team.filter(
      (u) =>
        (!role || u.role === role) &&
        (!search || normalize(`${u.fullName} ${u.email}`).includes(normalize(search))),
    )
    return okJson(paginate(rows, url))
  }),

  http.get(v1('/properties'), async ({ request }) => {
    await delay(380)
    const url = new URL(request.url)
    return okJson(paginate(filterProperties(url), url, toListItem))
  }),

  http.post(v1('/properties/extract'), async ({ request }) => {
    await delay(1400)
    const body = (await request.json()) as { text?: string }
    if (!body.text || body.text.trim().length < 20) {
      return errorJson(400, 'VALIDATION_ERROR', 'Pega un texto más completo de la propiedad')
    }
    return okJson(fakeExtract(body.text))
  }),

  // Tope de fotos elegibles para el asistente (antes de `/:id`).
  http.get(v1('/properties/assistant-media-limit'), () => okJson({ max: 10, perReply: 3 })),

  http.get(v1('/properties/:id'), async ({ params }) => {
    await delay(260)
    const p = properties.find((x) => x.id === params.id)
    return p ? okJson(toDetail(p)) : notFound('Propiedad')
  }),

  http.get(v1('/properties/:id/stats'), async ({ params }) => {
    await delay(320)
    const p = properties.find((x) => x.id === params.id)
    if (!p) return notFound('Propiedad')
    const own = appointments.filter((a) => a.propertyId === p.id)
    const byStatus = Object.fromEntries(
      APPOINTMENT_STATUSES.map((s) => [s, 0]),
    ) as PropertyStats['appointments']['byStatus']
    for (const a of own) byStatus[a.status] = (byStatus[a.status] ?? 0) + 1
    const stats: PropertyStats = {
      propertyId: p.id,
      viewCount: p.viewCount,
      lastViewedAt: p.lastViewedAt,
      distinctLeads: new Set(
        propertyViews.filter((v) => v.propertyId === p.id).map((v) => v.leadId),
      ).size,
      appointments: {
        total: own.length,
        upcoming: own.filter(
          (a) =>
            Date.parse(a.scheduledAt) > Date.now() &&
            ['scheduled', 'confirmed', 'pending_approval'].includes(a.status),
        ).length,
        byStatus,
      },
      openEscalations: 0,
    }
    return okJson(stats)
  }),

  http.post(v1('/properties'), async ({ request }) => {
    await delay(700)
    const parsed = propertyCreateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const { assistantMedia, ...input } = parsed.data
    const seq = properties.length + 1
    const row: PropertyRow = {
      ...input,
      id: mockId(),
      tenantId: TENANT_ID,
      propertyCode: input.propertyCode ?? `PROP-${String(seq).padStart(5, '0')}`,
      description: input.description ?? null,
      isForSale: input.isForSale || input.operationType === 'sale',
      isForRent: input.isForRent || input.operationType === 'rent',
      rentPrice: input.rentPrice ?? null,
      adminFee: input.adminFee ?? null,
      stratum: input.stratum ?? null,
      address: input.address || null,
      zone: input.zone ?? null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      totalArea: input.totalArea ?? null,
      builtArea: input.builtArea ?? null,
      yearBuilt: input.yearBuilt ?? null,
      ownerId: input.ownerId ?? null,
      contactForVisits: input.contactForVisits ?? null,
      media: [],
      viewCount: 0,
      lastViewedAt: null,
      createdBy: team[0]?.id ?? null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }
    properties.unshift(row)
    assistantSelections.set(row.id, assistantMedia)
    return okJson(toDetail(row), 201)
  }),

  http.patch(v1('/properties/:id'), async ({ params, request }) => {
    await delay(450)
    const p = properties.find((x) => x.id === params.id)
    if (!p) return notFound('Propiedad')
    const parsed = propertyUpdateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const { assistantMedia, ...rest } = parsed.data
    if (assistantMedia) {
      if (new Set(assistantMedia).size > 10) {
        return errorJson(400, 'VALIDATION_ERROR', 'Puedes elegir hasta 10 fotos o videos.', [
          { path: ['assistantMedia'], message: 'Puedes elegir hasta 10 fotos o videos.' },
        ])
      }
      assistantSelections.set(p.id, assistantMedia)
    }
    Object.assign(p, rest, { updatedAt: nowIso() })
    if (parsed.data.address === '') p.address = null
    return okJson(toDetail(p))
  }),

  http.delete(v1('/properties/:id'), async ({ params }) => {
    await delay(450)
    const i = properties.findIndex((x) => x.id === params.id)
    if (i < 0) return notFound('Propiedad')
    properties.splice(i, 1)
    return okJson({ id: String(params.id), deleted: true as const })
  }),

  http.post(v1('/properties/:id/duplicate'), async ({ params }) => {
    await delay(500)
    const p = properties.find((x) => x.id === params.id)
    if (!p) return notFound('Propiedad')
    const copy: PropertyRow = {
      ...p,
      id: mockId(),
      propertyCode: `PROP-${String(properties.length + 1).padStart(5, '0')}`,
      title: `Copia de ${p.title}`.slice(0, 200),
      status: 'inactive',
      isFeatured: false,
      viewCount: 0,
      lastViewedAt: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }
    properties.unshift(copy)
    return okJson(toDetail(copy), 201)
  }),

  http.post(v1('/properties/:id/views'), async ({ params }) => {
    const p = properties.find((x) => x.id === params.id)
    if (!p) return notFound('Propiedad')
    p.viewCount += 1
    p.lastViewedAt = iso(0)
    return okJson({ id: p.id, viewCount: p.viewCount, lastViewedAt: p.lastViewedAt })
  }),
]
