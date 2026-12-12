import {
  activeRouteSchema,
  confirmDeleteSchema,
  type MetaDiscoveredNumber,
  type MetaTemplatesState,
  metaDiscoverSchema,
  metaNumberConnectSchema,
  NUMBER_UNAVAILABLE_MESSAGE,
  numberCreateSchema,
  numberUpdateSchema,
  type RouteStatus,
  type WhatsappNumber,
  type WhatsappOverview,
  type WhatsappRoute,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import {
  apiError,
  daysAgo,
  json,
  minutesAgo,
  mockSessionUser,
  requireAdmin,
  uuid,
  v1,
} from './shared-b'
import { fakeQr } from './whatsapp-qr'

/*
 * Bandejas de WhatsApp (contrato packages/contracts/src/whatsapp-numbers.ts) en memoria:
 * una bandeja con las DOS vías conectadas (muestra "¿Qué vía usar?"; su vía QR «Sin recepción»,
 *), otra por QR anterior a SEC-40 ("Requiere reconectar") y una archivada. El QR "se escanea" al tercer sondeo del estado.
 */

interface MockRoute extends WhatsappRoute {
  qrCode: string | null
  pairingCode: string | null
  pollsLeft: number
}
interface MockNumber extends Omit<WhatsappNumber, 'routes' | 'state'> {
  routes: MockRoute[]
}

const overview: WhatsappOverview = {
  numbersLimit: 3,
  numbersUsed: 0,
  evolution: { configured: true },
  meta: { discovery: true, embeddedSignup: null },
}

const route = (provider: MockRoute['provider'], over: Partial<MockRoute> = {}): MockRoute => ({
  id: uuid(),
  provider,
  status: 'connected',
  active: false,
  connectedAt: daysAgo(30),
  requiresReconnect: false,
  qualityRating: provider === 'meta' ? 'GREEN' : null,
  externalId: provider === 'meta' ? '109876543210987' : `inmo-demo-${uuid().slice(0, 8)}`,
  lastError: null,
  receptionLostSince: null,
  createdAt: daysAgo(40),
  qrCode: null,
  pairingCode: null,
  pollsLeft: 0,
  ...over,
})

const base = (name: string, phone: string | null, over: Partial<MockNumber> = {}): MockNumber => ({
  id: uuid(),
  name,
  phoneE164: phone,
  isDefault: false,
  archivedAt: null,
  activeRouteId: null,
  routeChoiceNeeded: false,
  testMode: false,
  testContacts: [],
  warmupUntil: null,
  switchedAt: null,
  lastError: null,
  routes: [],
  createdAt: daysAgo(60),
  updatedAt: daysAgo(2),
  ...over,
})

/** Simulacro de una caída de canal (aviso rojo del panel y nota en la vía/tarjeta). */
export function mockChannelDown(): boolean {
  try {
    return globalThis.localStorage?.getItem('mockCanalCaido') === '1'
  } catch {
    return false
  }
}

function seed() {
  const principal = base('Ventas', '+573001234567', { isDefault: true, routeChoiceNeeded: true })
  principal.routes = [
    route('evolution', { active: true, receptionLostSince: minutesAgo(47) }),
    route('meta', { connectedAt: daysAgo(1) }),
  ]
  const arriendos = base('Arriendos', '+573104445566')
  arriendos.routes = [route('evolution', { active: true, requiresReconnect: true })]
  // Con `localStorage.mockCanalCaido = '1'` la línea de Arriendos aparece caída (aviso rojo).
  if (mockChannelDown()) {
    Object.assign(arriendos.routes[0] ?? {}, {
      status: 'disconnected',
      downSince: minutesAgo(25),
      requiresReconnect: false,
    })
  }
  const vieja = base('Sede norte', '+573209998877', { archivedAt: daysAgo(12) })
  vieja.routes = [route('evolution', { status: 'disconnected', connectedAt: null })]
  return [principal, arriendos, vieja]
}

const numbers: MockNumber[] = seed()

const live = () => numbers.filter((n) => !n.archivedAt)
const freeSlot = () => live().length < overview.numbersLimit
const sync = (n: MockNumber) => {
  for (const r of n.routes) r.active = r.id === n.activeRouteId
  n.updatedAt = new Date().toISOString()
}
for (const n of numbers) {
  n.activeRouteId = n.routes.find((r) => r.active)?.id ?? n.routes[0]?.id ?? null
  sync(n)
}

const stateOf = (n: MockNumber): WhatsappNumber['state'] => {
  if (n.archivedAt) return 'archived'
  if (!n.phoneE164) return 'pending'
  return n.routes.some((r) => r.status === 'connected') ? 'connected' : 'disconnected'
}

/** Lo que ve cada rol: el asesor y solo lectura sin datos técnicos (FIELD_POLICY.whatsapp). */
function publicNumber(n: MockNumber): WhatsappNumber {
  const admin = mockSessionUser()?.role !== 'agent' && mockSessionUser()?.role !== 'read_only'
  return {
    ...n,
    state: stateOf(n),
    testContacts: admin ? n.testContacts : [],
    lastError: admin ? n.lastError : null,
    routes: n.routes.map(({ qrCode: _q, pairingCode: _p, pollsLeft: _l, ...r }) => ({
      ...r,
      externalId: admin ? r.externalId : null,
      lastError: admin ? r.lastError : null,
    })),
  }
}

const statusOf = (n: MockNumber, r: MockRoute): RouteStatus => ({
  id: r.id,
  numberId: n.id,
  status: r.status,
  qrCode: r.status === 'connecting' ? r.qrCode : null,
  pairingCode: r.status === 'connecting' ? r.pairingCode : null,
  phoneNumber: r.status === 'connected' ? n.phoneE164 : null,
  connectedAt: r.connectedAt,
  lastError: r.lastError,
  requiresReconnect: r.requiresReconnect,
})

const find = (id: unknown) => numbers.find((n) => n.id === String(id))
const notFound = () => apiError(404, 'NOT_FOUND', 'Número de WhatsApp no encontrado')
const planLimit = () =>
  apiError(
    402,
    'PLAN_LIMIT',
    `Tu inmobiliaria puede tener ${overview.numbersLimit} números de WhatsApp conectados. Para agregar otro, pide a la plataforma que amplíe el límite.`,
    { resource: 'whatsappNumbers', current: live().length, limit: overview.numbersLimit },
  )

/** Empieza a vincular por QR la vía Evolution del número (la crea si no tiene). */
function startQr(n: MockNumber, pairingPhone?: string) {
  let evo = n.routes.find((r) => r.provider === 'evolution')
  if (!evo) {
    evo = route('evolution', { status: 'disconnected', connectedAt: null })
    n.routes.push(evo)
    if (!n.activeRouteId) n.activeRouteId = evo.id
  }
  evo.status = 'connecting'
  evo.qrCode = fakeQr(Date.now() % 100000)
  evo.pairingCode = pairingPhone ? 'WZ7K-4QPA' : null
  evo.pollsLeft = 3
  evo.lastError = null
  evo.requiresReconnect = false
  evo.receptionLostSince = null
  n.archivedAt = null
  sync(n)
  return { number: publicNumber(n), route: statusOf(n, evo) }
}

const TEMPLATE_NAMES = [
  ['cita_agendada', 'UTILITY'],
  ['cita_visita_propietario', 'UTILITY'],
  ['cita_cancelada', 'UTILITY'],
  ['escalacion_humano', 'UTILITY'],
  ['escalacion_propiedad', 'UTILITY'],
  ['consulta_disponibilidad', 'UTILITY'],
  ['recordatorio_24h', 'UTILITY'],
  ['recordatorio_1h', 'UTILITY'],
  ['retomar_conversacion', 'UTILITY'],
  ['seguimiento_cliente', 'MARKETING'],
] as const
const templates = new Map<string, MetaTemplatesState>()
function templatesOf(routeId: string): MetaTemplatesState {
  const found = templates.get(routeId)
  if (found) return found
  const state: MetaTemplatesState = {
    routeId,
    language: 'es',
    checkedAt: daysAgo(1),
    templates: TEMPLATE_NAMES.map(([name, category], i) => ({
      name,
      category,
      language: 'es',
      status: i < 5 ? 'approved' : i === 5 ? 'pending' : i === 6 ? 'rejected' : 'missing',
      reason: i === 6 ? 'El texto parece promocional: ajústalo a la cita del cliente' : null,
    })),
  }
  templates.set(routeId, state)
  return state
}

const DISCOVERABLE = [
  { phoneNumberId: '109876543210987', phoneE164: '+573001234567', verifiedName: 'Andina Ventas' },
  {
    phoneNumberId: '108765432109876',
    phoneE164: '+576045551234',
    verifiedName: 'Andina Propiedades',
  },
  { phoneNumberId: '107654321098765', phoneE164: '+573001112233', verifiedName: 'Otra cuenta' },
] as const

function discovered(): MetaDiscoveredNumber[] {
  return DISCOVERABLE.map((d) => {
    const mine = live().find((n) => n.phoneE164 === d.phoneE164)
    const meta = mine?.routes.find((r) => r.provider === 'meta')
    const active = mine?.routes.find((r) => r.id === mine.activeRouteId)
    const availability =
      d.phoneE164 === '+573001112233'
        ? 'unavailable'
        : meta?.status === 'connected'
          ? 'connected'
          : mine
            ? 'joins'
            : 'new'
    return {
      wabaId: '102030405060708',
      wabaName: 'Andina Propiedades S.A.S.',
      phoneNumberId: d.phoneNumberId,
      phoneE164: d.phoneE164,
      verifiedName: d.verifiedName,
      qualityRating: 'GREEN',
      needsRegistration: d.phoneE164 === '+576045551234',
      availability,
      numberId: availability === 'unavailable' ? null : (mine?.id ?? null),
      activeProvider: mine && active?.status === 'connected' ? active.provider : null,
    }
  })
}

const routeOf = (n: MockNumber, id: unknown) => n.routes.find((r) => r.id === String(id))
const bad = (issues: unknown) => apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', issues)

export const whatsappNumberHandlers: HttpHandler[] = [
  http.get(v1('/whatsapp/overview'), async () => {
    await delay(150)
    return json({ ...overview, numbersUsed: live().length })
  }),

  http.get(v1('/whatsapp/numbers'), async ({ request }) => {
    await delay(220)
    const archived = new URL(request.url).searchParams.get('archived') === 'true'
    const items = numbers.filter((n) => Boolean(n.archivedAt) === archived)
    return json({ items: items.map(publicNumber) })
  }),

  http.post(v1('/whatsapp/numbers'), async ({ request }) => {
    await delay(700)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = numberCreateSchema.safeParse(await request.json())
    if (!parsed.success) return bad(parsed.error.issues)
    let n = live().find((x) => !x.phoneE164 && x.routes.every((r) => r.status !== 'connected'))
    if (!n) {
      if (!freeSlot()) return planLimit()
      n = base(parsed.data.name ?? 'WhatsApp', null, { createdAt: new Date().toISOString() })
      numbers.push(n)
    } else if (parsed.data.name) n.name = parsed.data.name
    return json(startQr(n, parsed.data.pairingPhone), 201)
  }),

  http.get(v1('/whatsapp/numbers/:id'), async ({ params }) => {
    await delay(120)
    const n = find(params.id)
    return n ? json(publicNumber(n)) : notFound()
  }),

  http.patch(v1('/whatsapp/numbers/:id'), async ({ params, request }) => {
    await delay(300)
    const denied = requireAdmin()
    if (denied) return denied
    const n = find(params.id)
    if (!n) return notFound()
    const parsed = numberUpdateSchema.safeParse(await request.json())
    if (!parsed.success) return bad(parsed.error.issues)
    if (parsed.data.isDefault) for (const x of numbers) x.isDefault = x.id === n.id
    if (parsed.data.name) n.name = parsed.data.name
    if (parsed.data.testMode !== undefined) n.testMode = parsed.data.testMode
    sync(n)
    return json(publicNumber(n))
  }),

  http.delete(v1('/whatsapp/numbers/:id'), async ({ params, request }) => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    const n = find(params.id)
    if (!n) return notFound()
    const ok = confirmDeleteSchema.safeParse(await request.json().catch(() => ({})))
    if (!ok.success) return bad(ok.error.issues)
    const history = Boolean(n.phoneE164) || n.routes.some((r) => r.connectedAt)
    if (n.isDefault) {
      n.isDefault = false
      const next = live().find((x) => x.id !== n.id)
      if (next) next.isDefault = true
    }
    if (!history) {
      numbers.splice(numbers.indexOf(n), 1)
      return json({ id: n.id, outcome: 'deleted' as const })
    }
    n.archivedAt = new Date().toISOString()
    n.routeChoiceNeeded = false
    for (const r of n.routes) Object.assign(r, { status: 'disconnected', qrCode: null })
    sync(n)
    return json({ id: n.id, outcome: 'archived' as const })
  }),

  http.post(v1('/whatsapp/numbers/:id/connect'), async ({ params, request }) => {
    await delay(700)
    const denied = requireAdmin()
    if (denied) return denied
    const n = find(params.id)
    if (!n) return notFound()
    if (n.archivedAt && !freeSlot()) return planLimit()
    const body = (await request.json().catch(() => ({}))) as { pairingPhone?: string }
    return json(startQr(n, body.pairingPhone))
  }),

  http.post(v1('/whatsapp/numbers/:id/active-route'), async ({ params, request }) => {
    await delay(400)
    const denied = requireAdmin()
    if (denied) return denied
    const n = find(params.id)
    if (!n) return notFound()
    const parsed = activeRouteSchema.safeParse(await request.json())
    if (!parsed.success) return bad(parsed.error.issues)
    const r = routeOf(n, parsed.data.routeId)
    if (!r) return notFound()
    if (r.status !== 'connected') {
      return apiError(
        409,
        'INVALID_STATE',
        'Esa vía no está conectada: conéctala antes de elegirla',
      )
    }
    n.activeRouteId = r.id
    n.routeChoiceNeeded = false
    n.switchedAt = new Date().toISOString()
    if (parsed.data.disconnectOther)
      for (const o of n.routes) if (o.id !== r.id) o.status = 'disconnected'
    sync(n)
    return json(publicNumber(n))
  }),

  http.get(v1('/whatsapp/numbers/:id/routes/:routeId/status'), async ({ params }) => {
    await delay(180)
    const denied = requireAdmin()
    if (denied) return denied
    const n = find(params.id)
    const r = n && routeOf(n, params.routeId)
    if (!n || !r) return notFound()
    if (r.status === 'connecting') {
      r.pollsLeft -= 1
      if (r.pollsLeft <= 0) {
        r.status = 'connected'
        r.connectedAt = new Date().toISOString()
        n.phoneE164 ??= '+573005550199'
        sync(n)
      } else {
        r.qrCode = fakeQr(Date.now() % 100000)
      }
    }
    return json(statusOf(n, r))
  }),

  http.post(v1('/whatsapp/numbers/:id/routes/:routeId/unlink'), async ({ params }) => {
    await delay(450)
    const denied = requireAdmin()
    if (denied) return denied
    const n = find(params.id)
    const r = n && routeOf(n, params.routeId)
    if (!n || !r) return notFound()
    Object.assign(r, { status: 'disconnected', qrCode: null, pairingCode: null })
    n.routeChoiceNeeded = false
    sync(n)
    return json(statusOf(n, r))
  }),

  http.delete(v1('/whatsapp/numbers/:id/routes/:routeId'), async ({ params, request }) => {
    await delay(450)
    const denied = requireAdmin()
    if (denied) return denied
    const n = find(params.id)
    const r = n && routeOf(n, params.routeId)
    if (!n || !r) return notFound()
    const ok = confirmDeleteSchema.safeParse(await request.json().catch(() => ({})))
    if (!ok.success) return bad(ok.error.issues)
    n.routes = n.routes.filter((x) => x.id !== r.id)
    if (n.activeRouteId === r.id) {
      n.activeRouteId = n.routes.find((x) => x.status === 'connected')?.id ?? null
    }
    n.routeChoiceNeeded = false
    sync(n)
    return json({ id: r.id, outcome: 'deleted' as const })
  }),

  http.get(v1('/whatsapp/numbers/:id/routes/:routeId/templates'), async ({ params }) => {
    await delay(250)
    const denied = requireAdmin()
    if (denied) return denied
    return json(templatesOf(String(params.routeId)))
  }),

  http.post(v1('/whatsapp/numbers/:id/routes/:routeId/templates/sync'), async ({ params }) => {
    await delay(900)
    const denied = requireAdmin()
    if (denied) return denied
    const state = templatesOf(String(params.routeId))
    for (const t of state.templates) if (t.status === 'missing') t.status = 'pending'
    state.checkedAt = new Date().toISOString()
    return json(state)
  }),

  http.post(v1('/whatsapp/meta/discover'), async ({ request }) => {
    await delay(900)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = metaDiscoverSchema.safeParse(await request.json())
    if (!parsed.success) return bad(parsed.error.issues)
    return json({ discovery: overview.meta.discovery, numbers: discovered() })
  }),

  http.post(v1('/whatsapp/meta/connect'), async ({ request }) => {
    await delay(1100)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = metaNumberConnectSchema.safeParse(await request.json())
    if (!parsed.success) return bad(parsed.error.issues)
    const d = DISCOVERABLE.find((x) => x.phoneNumberId === parsed.data.phoneNumberId)
    const phone = d?.phoneE164 ?? '+576045550000'
    if (phone === '+573001112233') {
      return apiError(409, 'CONFLICT', NUMBER_UNAVAILABLE_MESSAGE, { reason: 'number_unavailable' })
    }
    if (d?.phoneE164 === '+576045551234' && !parsed.data.pin) {
      return apiError(400, 'VALIDATION_ERROR', 'Meta pide el PIN de verificación en dos pasos')
    }
    let n = numbers.find((x) => x.phoneE164 === phone)
    if (!n || n.archivedAt) {
      if (!freeSlot()) return planLimit()
    }
    if (!n) {
      n = base(parsed.data.name ?? d?.verifiedName ?? 'WhatsApp', phone)
      numbers.push(n)
    }
    n.archivedAt = null
    n.routes = n.routes.filter((r) => r.provider !== 'meta')
    const meta = route('meta', {
      connectedAt: new Date().toISOString(),
      externalId: parsed.data.phoneNumberId,
    })
    n.routes.push(meta)
    const otherActive = n.routes.find((r) => r.id === n.activeRouteId && r.status === 'connected')
    if (!otherActive || parsed.data.makeActive) n.activeRouteId = meta.id
    else n.routeChoiceNeeded = true
    sync(n)
    return json({ number: publicNumber(n), route: statusOf(n, meta) })
  }),

  http.post(v1('/whatsapp/meta/embedded-signup'), async () => {
    await delay(300)
    return apiError(503, 'NOT_CONFIGURED', 'Conectar con Facebook no está configurado')
  }),
]
