import { type ApiKey, apiKeyCreateSchema, apiKeyUpdateSchema } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import {
  apiError,
  daysAgo,
  hoursAgo,
  json,
  MOCK_USER_IDS,
  mockSessionUser,
  requireAdmin,
  uuid,
  v1,
} from './shared-b'

const keys: ApiKey[] = [
  {
    id: 'e5f6a7b8-1c2d-4e3f-8a4b-5c6d7e8f9a01',
    name: 'Formulario del sitio web',
    label: 'Envía los contactos del sitio como leads',
    keyPrefix: '3f9a2c71',
    scopes: ['read', 'write'],
    isActive: true,
    rateLimitPerMinute: 60,
    lastUsedAt: hoursAgo(2),
    expiresAt: null,
    createdBy: MOCK_USER_IDS.admin,
    createdAt: daysAgo(75),
  },
  {
    id: 'e5f6a7b8-2d3e-4f4a-9b5c-6d7e8f9a0b02',
    name: 'Reportes Power BI',
    label: null,
    keyPrefix: 'b81e04d9',
    scopes: ['read'],
    isActive: false,
    rateLimitPerMinute: 30,
    lastUsedAt: daysAgo(40),
    expiresAt: null,
    createdBy: MOCK_USER_IDS.admin,
    createdAt: daysAgo(120),
  },
]

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')

export const apiKeysHandlers: HttpHandler[] = [
  http.get(v1('/api-keys'), async () => {
    await delay(230)
    const denied = requireAdmin()
    if (denied) return denied
    return json({ items: keys })
  }),

  http.post(v1('/api-keys'), async ({ request }) => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = apiKeyCreateSchema.safeParse(await request.json())
    if (!parsed.success)
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    const hex = randomHex(32)
    const key: ApiKey = {
      id: uuid(),
      name: parsed.data.name,
      label: parsed.data.label ?? null,
      keyPrefix: hex.slice(0, 8),
      scopes: parsed.data.scopes,
      isActive: true,
      rateLimitPerMinute: parsed.data.rateLimitPerMinute,
      lastUsedAt: null,
      expiresAt: parsed.data.expiresAt ?? null,
      createdBy: mockSessionUser()?.id ?? null,
      createdAt: new Date().toISOString(),
    }
    keys.unshift(key)
    // La clave completa solo viaja en esta respuesta (la API guarda su SHA-256).
    return json({ ...key, key: `imb_${hex}` }, 201)
  }),

  http.patch(v1('/api-keys/:id'), async ({ params, request }) => {
    await delay(350)
    const denied = requireAdmin()
    if (denied) return denied
    const k = keys.find((x) => x.id === String(params.id))
    if (!k) return apiError(404, 'NOT_FOUND', 'API key no encontrada')
    if (!k.isActive) return apiError(409, 'INVALID_STATE', 'La API key está revocada')
    const parsed = apiKeyUpdateSchema.safeParse(await request.json())
    if (!parsed.success)
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    const v = parsed.data
    if (v.name !== undefined) k.name = v.name
    if (v.label !== undefined) k.label = v.label ?? null
    if (v.scopes !== undefined) k.scopes = v.scopes
    if (v.rateLimitPerMinute !== undefined) k.rateLimitPerMinute = v.rateLimitPerMinute
    if (v.expiresAt !== undefined) k.expiresAt = v.expiresAt
    return json(k)
  }),

  http.post(v1('/api-keys/:id/rotate'), async ({ params }) => {
    await delay(450)
    const denied = requireAdmin()
    if (denied) return denied
    const k = keys.find((x) => x.id === String(params.id))
    if (!k) return apiError(404, 'NOT_FOUND', 'API key no encontrada')
    if (!k.isActive) return apiError(409, 'INVALID_STATE', 'No se puede rotar una API key revocada')
    const hex = randomHex(32)
    k.keyPrefix = hex.slice(0, 8)
    k.lastUsedAt = null
    return json({ ...k, key: `imb_${hex}` })
  }),

  http.post(v1('/api-keys/:id/revoke'), async ({ params }) => {
    await delay(350)
    const denied = requireAdmin()
    if (denied) return denied
    const k = keys.find((x) => x.id === String(params.id))
    if (!k) return apiError(404, 'NOT_FOUND', 'API key no encontrada')
    k.isActive = false
    return json(k)
  }),

  http.delete(v1('/api-keys/:id'), async ({ params }) => {
    await delay(350)
    const denied = requireAdmin()
    if (denied) return denied
    const i = keys.findIndex((x) => x.id === String(params.id))
    if (i < 0) return apiError(404, 'NOT_FOUND', 'API key no encontrada')
    keys.splice(i, 1)
    return json({ id: String(params.id), deleted: true as const })
  }),
]
