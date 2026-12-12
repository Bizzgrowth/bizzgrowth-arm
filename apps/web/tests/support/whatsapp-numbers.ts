import type {
  RouteStatus,
  WhatsappNumber,
  WhatsappOverview,
  WhatsappRoute,
} from '@inmobiliaria/contracts'

/* Datos de prueba de las bandejas de WhatsApp (contrato whatsapp-numbers.ts). */

export const NOW = '2026-11-22T15:00:00.000Z'
export const NUMBER_ID = '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c01'
export const EVO_ID = '7b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d02'
export const META_ID = '8c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e03'

export const route = (over: Partial<WhatsappRoute> = {}): WhatsappRoute => ({
  id: EVO_ID,
  provider: 'evolution',
  status: 'connected',
  active: true,
  connectedAt: NOW,
  requiresReconnect: false,
  qualityRating: null,
  externalId: 'inmo-andina-7b2c3d4e',
  lastError: null,
  receptionLostSince: null,
  createdAt: NOW,
  ...over,
})

export const number = (over: Partial<WhatsappNumber> = {}): WhatsappNumber => ({
  id: NUMBER_ID,
  name: 'Ventas',
  phoneE164: '+573001234567',
  isDefault: true,
  state: 'connected',
  archivedAt: null,
  activeRouteId: EVO_ID,
  routeChoiceNeeded: false,
  testMode: false,
  testContacts: [],
  warmupUntil: null,
  switchedAt: null,
  lastError: null,
  routes: [route()],
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
})

/** El mismo número por QR (activa) y por Meta (en espera), pendiente de elegir. */
export const twoRoutes = () =>
  number({
    routeChoiceNeeded: true,
    routes: [
      route(),
      route({
        id: META_ID,
        provider: 'meta',
        active: false,
        qualityRating: 'GREEN',
        externalId: '1098765',
      }),
    ],
  })

export const overview = (over: Partial<WhatsappOverview> = {}): WhatsappOverview => ({
  numbersLimit: 2,
  numbersUsed: 1,
  evolution: { configured: true },
  meta: { discovery: true, embeddedSignup: null },
  ...over,
})

export const routeStatus = (over: Partial<RouteStatus> = {}): RouteStatus => ({
  id: EVO_ID,
  numberId: NUMBER_ID,
  status: 'connecting',
  qrCode: 'data:image/svg+xml;utf8,%3Csvg%2F%3E',
  pairingCode: null,
  phoneNumber: null,
  connectedAt: null,
  lastError: null,
  requiresReconnect: false,
  ...over,
})
