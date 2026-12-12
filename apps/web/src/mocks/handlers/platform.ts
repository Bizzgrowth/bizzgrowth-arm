import type {
  ModerationMediaItem,
  ModerationPropertySummary,
  PartnerRequestSummary,
  PlatformAuditEntry,
  PlatformOverview,
  PlatformTenantSummary,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, HttpResponse, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { MOCK_FACES } from './mock-faces'
import { daysAgo, demoImage, hoursAgo, json, MOCK_TENANT_ID, paginate } from './shared-b'

/*
 * Consola de plataforma de demostración (para revisar en el navegador que vive dentro del
 * panel). Solo responde a la cuenta superadministradora del mock (`root@demo.co`); a cualquier
 * otra, la misma 404 que la API. Datos fijos de solo lectura (las acciones responden 409).
 */

const PLATFORM_ADMIN_KEY = 'inmo-mock-db-v2'
const p = (path: string) => `${API_BASE}/platform${path}`

/** ¿La sesión del mock es del superadministrador? (mismo almacén que el mock de auth). */
export function isPlatformAdmin(): boolean {
  try {
    const db = JSON.parse(localStorage.getItem(PLATFORM_ADMIN_KEY) ?? 'null') as {
      sessionUserId: string | null
      users: { id: string; platformAdmin?: boolean }[]
    } | null
    return !!db?.users.find((u) => u.id === db.sessionUserId)?.platformAdmin
  } catch {
    return false
  }
}

const notFound = () =>
  HttpResponse.json(
    { success: false, error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } },
    { status: 404 },
  )

const TENANTS: PlatformTenantSummary[] = [
  {
    id: MOCK_TENANT_ID,
    name: 'Inmobiliaria Demo',
    slug: 'demo',
    city: 'Medellín',
    logoUrl: null,
    status: 'active',
    portalEnabled: true,
    tenantCatalogEnabled: true,
    visibleInPortal: true,
    suspendedAt: null,
    createdAt: daysAgo(40),
    counts: { properties: 24, activeProperties: 19, leads: 86, users: 3 },
  },
  {
    id: '4b8d6a2e-1c3f-4e5a-9b7d-2f6e8a1c3d50',
    name: 'Altos del Poblado',
    slug: 'altos-del-poblado',
    city: 'Envigado',
    logoUrl: null,
    status: 'active',
    portalEnabled: false,
    tenantCatalogEnabled: true,
    visibleInPortal: false,
    suspendedAt: null,
    createdAt: daysAgo(3),
    counts: { properties: 6, activeProperties: 6, leads: 4, users: 1 },
  },
]
const ref = (t: PlatformTenantSummary) => ({ id: t.id, name: t.name, slug: t.slug })
const [DEMO, ALTOS] = TENANTS as [PlatformTenantSummary, PlatformTenantSummary]

const REQUESTS: PartnerRequestSummary[] = [
  ['Casa Andina Bienes Raíces', 'Mariana Ochoa', 'Bogotá', '11-50', 'new', 2],
  ['Hogar Caribe', 'Andrés Pérez', 'Barranquilla, Cartagena', '51-100', 'new', 20],
  ['Altos del Poblado', 'Juliana Restrepo', 'Medellín, Envigado', '101-500', 'approved', 74],
  ['Inversiones Llano', 'Camilo Rojas', 'Villavicencio', '1-10', 'contacted', 120],
].map(([companyName, contactName, cities, propertyRange, status, hours], i) => ({
  id: `9a1e5c7b-0d2f-4a6c-8e1b-3c5d7f9a1b${String(i).padStart(2, '0')}`,
  companyName: String(companyName),
  contactName: String(contactName),
  email: `contacto${i}@inmobiliaria.test`,
  phone: `+57300456123${i}`,
  cities: String(cities),
  propertyRange: String(propertyRange),
  status: status as PartnerRequestSummary['status'],
  hasNotes: i === 3,
  createdAt: hoursAgo(Number(hours)),
  reviewedAt: status === 'new' ? null : hoursAgo(Number(hours) - 1),
}))

const ADULT_ID = '5e2c8a1f-7b3d-4f6a-9c0e-1d2b3a4c5e60'
const DOUBT_ID = '5e2c8a1f-7b3d-4f6a-9c0e-1d2b3a4c5e61'

const MEDIA: ModerationMediaItem[] = [
  {
    id: ADULT_ID,
    tenant: ref(ALTOS),
    kind: 'image',
    status: 'rejected',
    alertStatus: 'open',
    score: 0.94,
    reason:
      'La foto parece contenido para adultos (desnudos o contenido sexual): la propiedad no se publica mientras la tenga. Quítala o reemplázala y se publicará sola; si es un error, escribe a soporte.',
    previewUrl: null,
    url: `/media/${ALTOS.id}/properties/${ADULT_ID}/image.webp`,
    originalName: 'habitacion.jpg',
    restorable: true,
    blocksPublication: true,
    properties: [
      { id: '7d3e9f1a-2b4c-4d6e-8f0a-1b2c3d4e5f70', title: 'Apartaestudio en Envigado' },
    ],
    createdAt: hoursAgo(3),
    moderatedAt: hoursAgo(3),
  },
  {
    id: DOUBT_ID,
    tenant: ref(DEMO),
    kind: 'image',
    status: 'approved',
    alertStatus: 'open',
    score: 0.52,
    reason:
      'La foto podría tener contenido para adultos. Sigue publicada y la plataforma la revisará; si no es del inmueble, quítala.',
    previewUrl: demoImage('1586023492125-27b2c045efd7', 640),
    url: demoImage('1586023492125-27b2c045efd7'),
    originalName: 'sala.jpg',
    restorable: false,
    blocksPublication: false,
    properties: [
      { id: '7d3e9f1a-2b4c-4d6e-8f0a-1b2c3d4e5f71', title: 'Casa campestre en Llanogrande' },
    ],
    createdAt: hoursAgo(9),
    moderatedAt: hoursAgo(9),
  },
]

const moderationOf = (status: ModerationPropertySummary['moderation']['status']) => ({
  status,
  reason: null,
  flags: [],
  moderatedAt: null,
  blockedMedia: [],
})

const PROPERTIES: ModerationPropertySummary[] = [
  {
    id: '7d3e9f1a-2b4c-4d6e-8f0a-1b2c3d4e5f70',
    tenant: ref(ALTOS),
    propertyCode: 'PROP-00004',
    title: 'Apartaestudio en Envigado',
    propertyType: 'apartment',
    operationType: 'rent',
    price: 0,
    rentPrice: 1_850_000,
    currency: 'COP',
    city: 'Envigado',
    status: 'active',
    moderation: moderationOf('blocked'),
    alertStatus: null,
    coverUrl: null,
    mediaAlerts: 1,
    createdAt: hoursAgo(4),
    updatedAt: hoursAgo(3),
  },
  {
    id: '7d3e9f1a-2b4c-4d6e-8f0a-1b2c3d4e5f72',
    tenant: ref(DEMO),
    propertyCode: 'PROP-00031',
    title: 'Lote para bodega en Rionegro',
    propertyType: 'land',
    operationType: 'sale',
    price: 450,
    rentPrice: null,
    currency: 'COP',
    city: 'Rionegro',
    status: 'active',
    moderation: {
      ...moderationOf('approved'),
      flags: [
        {
          code: 'price_too_low',
          severity: 'warning',
          field: 'price',
          message: 'El precio de venta parece muy bajo (450). Si es un error, corrígelo.',
          source: 'rules',
        },
      ],
    },
    alertStatus: 'open',
    coverUrl: demoImage('1500382017468-9049fed747ef', 640),
    mediaAlerts: 0,
    createdAt: daysAgo(1),
    updatedAt: hoursAgo(20),
  },
]

const AUDIT: PlatformAuditEntry[] = [
  ['partner_request.approved', 'partner_request', null, REQUESTS[2], 70],
  ['property.moderation_reviewed', 'property', DEMO, null, 30],
  ['tenant.portal_disabled', 'tenant', ALTOS, null, 26],
].map(([action, entity, tenant, request, hours], i) => ({
  id: `3c5e7a9b-1d2f-4a6c-8e0b-2d4f6a8c0e${String(i).padStart(2, '0')}`,
  action: String(action),
  entity: String(entity),
  entityId: null,
  tenant: tenant
    ? { id: (tenant as PlatformTenantSummary).id, name: (tenant as PlatformTenantSummary).name }
    : null,
  request: request
    ? {
        id: (request as PartnerRequestSummary).id,
        companyName: (request as PartnerRequestSummary).companyName,
      }
    : null,
  actor: {
    id: '0b7c9e1a-3d5f-4a2c-8e6b-9f1d3a5c7e90',
    fullName: 'Root Plataforma',
    avatarUrl: MOCK_FACES['admin@demo.co'] ?? null,
  },
  diff: null,
  createdAt: hoursAgo(Number(hours)),
}))

const OVERVIEW: PlatformOverview = {
  requests: { new: 2, contacted: 1, approved: 1, rejected: 0 },
  tenants: { total: 2, active: 2, suspended: 0, inPortal: 1 },
  moderation: { pendingProperties: 1, mediaInReview: 2 },
}

/** Envuelve un manejador: solo para el superadministrador del mock. */
const guarded =
  (fn: (url: URL) => unknown) =>
  async ({ request }: { request: Request }) => {
    await delay(150)
    if (!isPlatformAdmin()) return notFound()
    return json(fn(new URL(request.url)))
  }

export const platformHandlers: HttpHandler[] = [
  http.get(
    p('/me'),
    guarded(() => ({
      userId: '0b7c9e1a-3d5f-4a2c-8e6b-9f1d3a5c7e90',
      email: 'root@demo.co',
      fullName: 'Root Plataforma',
      role: 'superadmin',
      permissions: ['platform:session'],
    })),
  ),
  http.get(
    p('/overview'),
    guarded(() => OVERVIEW),
  ),
  http.get(
    p('/moderation/alerts/count'),
    guarded(() => ({ total: 3, properties: 1, media: 2 })),
  ),
  http.get(
    p('/partner-requests'),
    guarded((url) => {
      const status = url.searchParams.get('status')
      return paginate(
        REQUESTS.filter((r) => !status || r.status === status),
        url,
      )
    }),
  ),
  http.get(
    p('/tenants'),
    guarded((url) => paginate(TENANTS, url)),
  ),
  http.get(
    p('/moderation/properties'),
    guarded((url) => {
      const view = url.searchParams.get('view') ?? 'open'
      return paginate(
        PROPERTIES.filter((x) =>
          view === 'hidden'
            ? x.moderation.status !== 'approved'
            : view === 'open'
              ? x.alertStatus === 'open'
              : x.alertStatus === 'reviewed',
        ),
        url,
      )
    }),
  ),
  http.get(
    p('/moderation/media'),
    guarded((url) => {
      const view = url.searchParams.get('view') ?? 'open'
      return paginate(
        MEDIA.filter((x) =>
          view === 'hidden'
            ? x.status === 'rejected'
            : view === 'open'
              ? x.alertStatus === 'open'
              : x.alertStatus === 'reviewed',
        ),
        url,
      )
    }),
  ),
  http.get(
    p('/audit-log'),
    guarded((url) => paginate(AUDIT, url)),
  ),
]
