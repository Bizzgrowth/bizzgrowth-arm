import {
  INTEGRATION_KINDS,
  INTEGRATION_LABELS,
  type IntegrationKind,
  type IntegrationStatus,
  integrationKindSchema,
  integrationUpdateSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, daysAgo, json, requireAdmin, v1 } from './shared-b'
import { MOCK_VOICE_CATALOG } from './voice'

/** Secretos obligatorios para considerar "configurada" cada integración. */
const REQUIRED_SECRETS: Record<IntegrationKind, string[]> = {
  wasi: ['token'],
  notion: ['token'],
  stripe: ['secret_key'],
  // Como la API: el correo funciona sin contraseña (servidores sin autenticación).
  email: [],
  twilio: ['auth_token'],
  meta_app: ['app_secret'],
  elevenlabs: ['api_key'],
}

const blank = (kind: IntegrationKind): IntegrationStatus => ({
  kind,
  label: INTEGRATION_LABELS[kind],
  enabled: false,
  config: {},
  secretsSet: [],
  configured: false,
  source: 'none',
  updatedAt: null,
})

const state = new Map<IntegrationKind, IntegrationStatus>(
  INTEGRATION_KINDS.map((k) => [k, blank(k)]),
)
// Wasi publicando (sincronización automática) y Notion configurado con la automática apagada.
state.set('wasi', {
  ...blank('wasi'),
  enabled: true,
  config: {
    api_url: 'https://api.wasi.co/v1',
    id_company: '18452',
    default_city: 'Medellín',
    defaults: { id_country: 1, id_region: 2, id_city: 3 },
    sync_enabled: true,
  },
  secretsSet: ['token'],
  configured: true,
  source: 'tenant',
  updatedAt: daysAgo(6),
})
state.set('notion', {
  ...blank('notion'),
  enabled: true,
  config: { database_id: 'a1b2c3d4e5f6', owners_database_id: 'f6e5d4c3b2a1' },
  secretsSet: ['token'],
  configured: true,
  source: 'tenant',
  updatedAt: daysAgo(3),
})

state.set('elevenlabs', {
  ...blank('elevenlabs'),
  enabled: true,
  config: { key_last4: 'k3Yz' },
  secretsSet: ['api_key'],
  configured: true,
  source: 'tenant',
  updatedAt: daysAgo(1),
})

/** Estado actual de una integración (lo usan los mocks de sincronización). */
export const integrationState = (kind: IntegrationKind) => state.get(kind) ?? blank(kind)

const isConfigured = (s: IntegrationStatus) =>
  s.enabled &&
  (s.source === 'env' || REQUIRED_SECRETS[s.kind].every((k) => s.secretsSet.includes(k)))

function kindOf(raw: unknown) {
  const parsed = integrationKindSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

export const integrationsHandlers: HttpHandler[] = [
  http.get(v1('/integrations'), async () => {
    await delay(260)
    const denied = requireAdmin()
    if (denied) return denied
    return json({ items: INTEGRATION_KINDS.map((k) => state.get(k) ?? blank(k)) })
  }),

  http.get(v1('/integrations/:kind'), async ({ params }) => {
    const kind = kindOf(params.kind)
    if (!kind) return apiError(404, 'NOT_FOUND', 'Integración no encontrada')
    return json(state.get(kind) ?? blank(kind))
  }),

  http.put(v1('/integrations/:kind'), async ({ params, request }) => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    const kind = kindOf(params.kind)
    if (!kind) return apiError(404, 'NOT_FOUND', 'Integración no encontrada')
    const parsed = integrationUpdateSchema(kind).safeParse(await request.json())
    if (!parsed.success)
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    const current = state.get(kind) ?? blank(kind)
    const secretsSet = new Set(current.secretsSet)
    for (const [k, v] of Object.entries(parsed.data.secrets ?? {})) {
      if (v === null) secretsSet.delete(k)
      else if (typeof v === 'string') secretsSet.add(k)
    }
    const touchedTenant = parsed.data.config !== undefined || parsed.data.secrets !== undefined
    const next: IntegrationStatus = {
      ...current,
      enabled: parsed.data.enabled ?? current.enabled,
      config: parsed.data.config ? { ...parsed.data.config } : current.config,
      secretsSet: [...secretsSet],
      source: touchedTenant ? 'tenant' : current.source,
      updatedAt: new Date().toISOString(),
    }
    next.configured = isConfigured(next)
    state.set(kind, next)
    return json(next)
  }),

  http.post(v1('/integrations/:kind/test'), async ({ params }) => {
    await delay(1100)
    const denied = requireAdmin()
    if (denied) return denied
    const kind = kindOf(params.kind)
    if (!kind) return apiError(404, 'NOT_FOUND', 'Integración no encontrada')
    const s = state.get(kind) ?? blank(kind)
    if (!s.enabled && s.source === 'tenant')
      return json({
        ok: false,
        message: 'Está deshabilitada: actívala con el interruptor para usarla',
      })
    if (!s.configured) {
      const missing = REQUIRED_SECRETS[kind].filter((k) => !s.secretsSet.includes(k))
      return json({
        ok: false,
        message: missing.length
          ? `No configurada: falta ${missing.join(', ')}`
          : 'No configurada: pulsa «Conectar» y completa sus datos',
      })
    }
    if (kind === 'elevenlabs') {
      return json({
        ok: true,
        message: `ElevenLabs conectado: plan ${MOCK_VOICE_CATALOG.plan.tier}, ${MOCK_VOICE_CATALOG.plan.creditsLeft.toLocaleString('es-CO')} créditos disponibles y ${MOCK_VOICE_CATALOG.voices.length} voces`,
        voice: MOCK_VOICE_CATALOG,
      })
    }
    return json({ ok: true, message: `Conexión exitosa con ${s.label}` })
  }),

  http.delete(v1('/integrations/:kind'), async ({ params }) => {
    await delay(400)
    const denied = requireAdmin()
    if (denied) return denied
    const kind = kindOf(params.kind)
    if (!kind) return apiError(404, 'NOT_FOUND', 'Integración no encontrada')
    const next = blank(kind)
    state.set(kind, next)
    return json(next)
  }),
]
