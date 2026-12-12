import { type AuthSession, ok, type UserRole } from '@inmobiliaria/contracts'
import { CONSENT_TEXTS, LEGAL_DOCUMENTS } from '@inmobiliaria/contracts/legal'
import { delay, HttpResponse, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { apiKeysHandlers } from './handlers/api-keys'
import { appointmentReminderHandlers } from './handlers/appointment-reminders'
import { appointmentUnseenHandlers } from './handlers/appointment-unseen'
import { appointmentHandlers } from './handlers/appointments'
import { assistantConfigHandlers } from './handlers/assistant-config'
import { automationsHandlers } from './handlers/automations'
import { billingHandlers } from './handlers/billing'
import { copilotHandlers } from './handlers/copilot'
import { copilotHistoryHandlers } from './handlers/copilot-history'
import { dashboardHandlers } from './handlers/dashboard'
import { dashboardReportsHandlers } from './handlers/dashboard-reports'
import { dataRightsHandlers } from './handlers/data-rights'
import { documentsHandlers } from './handlers/documents'
import { escalationsHandlers } from './handlers/escalations'
import { excludedHandlers } from './handlers/excluded'
import { externalSyncHandlers } from './handlers/external-sync'
import { geoHandlers } from './handlers/geo'
import { importsHandlers } from './handlers/imports'
import { inboxHandlers } from './handlers/inbox'
import { inboxAvatarHandlers } from './handlers/inbox-avatars'
import { inboxGroupHandlers } from './handlers/inbox-groups'
import { inboxRichHandlers } from './handlers/inbox-rich'
import { inboxSuggestHandlers } from './handlers/inbox-suggest'
import { inboxToolHandlers } from './handlers/inbox-tools'
import { integrationsHandlers } from './handlers/integrations'
import { leadNoteHandlers } from './handlers/lead-notes'
import { leadHandlers } from './handlers/leads'
import { menusHandlers } from './handlers/menus'
import { monitorHandlers } from './handlers/monitor'
import { ownerHandlers } from './handlers/owners'
import { platformHandlers } from './handlers/platform'
import { platformAiHandlers } from './handlers/platform-ai'
import { propertyHandlers } from './handlers/properties'
import { propertyMediaHandlers } from './handlers/property-media'
import { publicHandlers } from './handlers/public'
import { settingsHandlers } from './handlers/settings'
import { MOCK_TENANT_ID, MOCK_USER_IDS } from './handlers/shared-b'
import { teamReportsHandlers } from './handlers/team-reports'
import { usersHandlers } from './handlers/users'
import { voiceHandlers } from './handlers/voice'
import { webhookHandlers } from './handlers/webhooks'
import { whatsappHandlers } from './handlers/whatsapp'
import { whatsappNumberHandlers } from './handlers/whatsapp-numbers'

/**
 * Mocks de desarrollo (MSW) que imitan Better Auth + el endpoint propio de registro.
 * Solo se cargan con `VITE_USE_MOCKS=true` en `vite` (dev). Estado en localStorage.
 */

interface MockUser {
  id: string
  email: string
  name: string
  password: string
  role: UserRole
  tenantId: string
  /** Avatar (lo sincroniza el mock de usuarios). */
  image?: string | null
  /** Superadministrador de la plataforma con 2FA (consola `/plataforma`). */
  platformAdmin?: boolean
  /** Activada sin aceptar los términos de su cuenta (la web pide aceptarlos). */
  legalPending?: boolean
}

interface MockTenant {
  id: string
  name: string
  slug: string
  /** Logo (lo sincroniza el mock de configuración). */
  logoUrl?: string | null
}

// v2: ids UUID (los contratos validan `uuid` en asignados, autores, etc.).
const STORE_KEY = 'inmo-mock-db-v2'
const DEMO_PASSWORD = 'Demo1234'

interface MockDb {
  users: MockUser[]
  tenants: MockTenant[]
  sessionUserId: string | null
}

const seed = (): MockDb => ({
  tenants: [{ id: MOCK_TENANT_ID, name: 'Inmobiliaria Demo', slug: 'demo' }],
  users: [
    {
      id: MOCK_USER_IDS.admin,
      email: 'admin@demo.co',
      name: 'Laura Restrepo',
      password: DEMO_PASSWORD,
      role: 'admin',
      tenantId: MOCK_TENANT_ID,
    },
    {
      id: MOCK_USER_IDS.agent,
      email: 'agente@demo.co',
      name: 'Carlos Gómez',
      password: DEMO_PASSWORD,
      role: 'agent',
      tenantId: MOCK_TENANT_ID,
    },
    {
      id: MOCK_USER_IDS.readOnly,
      email: 'lectura@demo.co',
      name: 'Sofía Martínez',
      password: DEMO_PASSWORD,
      role: 'read_only',
      tenantId: MOCK_TENANT_ID,
    },
    {
      id: '0b7c9e1a-3d5f-4a2c-8e6b-9f1d3a5c7e90',
      email: 'root@demo.co',
      name: 'Root Plataforma',
      password: DEMO_PASSWORD,
      role: 'admin',
      tenantId: MOCK_TENANT_ID,
      platformAdmin: true,
    },
    {
      id: '5d2e8f4a-1b3c-4e6d-9a7f-2c4b6d8e0f13',
      email: 'nuevo@demo.co',
      name: 'Valentina Ortiz',
      password: DEMO_PASSWORD,
      role: 'agent',
      tenantId: MOCK_TENANT_ID,
      legalPending: true,
    },
  ],
  sessionUserId: null,
})

function load(): MockDb {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (raw) return JSON.parse(raw) as MockDb
  } catch {
    // estado corrupto: se reinicia
  }
  return seed()
}

function save(db: MockDb) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(db))
  } catch {
    // sin persistencia
  }
}

function toSession(db: MockDb): AuthSession | null {
  const user = db.users.find((u) => u.id === db.sessionUserId)
  const tenant = user && db.tenants.find((t) => t.id === user.tenantId)
  if (!user || !tenant) return null
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image ?? null,
      role: user.role,
      ...(user.platformAdmin ? { platformAdmin: true, twoFactorEnabled: true } : {}),
    },
    session: {
      id: `s-${user.id}`,
      expiresAt: new Date(Date.now() + 7 * 864e5),
      ...(user.legalPending ? { legalAcceptanceRequired: true } : {}),
    },
    tenant: {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      logoUrl: tenant.logoUrl ?? null,
    },
  }
}

const auth = (path: string) => `${API_BASE}/auth${path}`

export const handlers = [
  http.get(`${API_BASE}/health`, () =>
    HttpResponse.json(
      ok({
        status: 'ok',
        service: 'api (mock)',
        version: '2.0.0',
        uptimeSeconds: 1,
        checks: { db: 'ok' },
      }),
    ),
  ),

  http.get(auth('/get-session'), async () => {
    await delay(120)
    return HttpResponse.json(toSession(load()))
  }),

  http.post(auth('/sign-in/email'), async ({ request }) => {
    await delay(550)
    const body = (await request.json()) as { email?: string; password?: string }
    const db = load()
    const user = db.users.find(
      (u) => u.email === body.email?.toLowerCase() && u.password === body.password,
    )
    if (!user) {
      return HttpResponse.json(
        { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' },
        { status: 401 },
      )
    }
    db.sessionUserId = user.id
    save(db)
    return HttpResponse.json({
      redirect: false,
      token: 'mock-token',
      user: { id: user.id, email: user.email, name: user.name },
    })
  }),

  http.post(auth('/sign-out'), async () => {
    await delay(200)
    const db = load()
    db.sessionUserId = null
    save(db)
    return HttpResponse.json({ success: true })
  }),

  http.get(auth('/config'), () =>
    HttpResponse.json(
      ok({
        captcha: null,
        captchaRequired: false,
        emailVerificationRequired: false,
        passwordMinLength: 12,
        passwordMaxLength: 128,
      }),
    ),
  ),

  http.get(auth('/security'), () =>
    HttpResponse.json(
      ok({
        twoFactorEnabled: false,
        twoFactorRequired: false,
        mfaPlatformMinimum: 'none',
        notifyNewSignIn: true,
        emailVerified: true,
        passwordChangedAt: null,
      }),
    ),
  ),

  http.get(auth('/security/sessions'), () => {
    const session = toSession(load())
    return HttpResponse.json(
      ok({
        items: session
          ? [
              {
                id: session.session.id,
                current: true,
                createdAt: new Date().toISOString(),
                lastActiveAt: new Date().toISOString(),
                expiresAt: session.session.expiresAt.toISOString(),
                ipAddress: '127.0.0.1',
                device: { browser: 'Chrome', os: 'Linux', mobile: false, label: 'Chrome en Linux' },
              },
            ]
          : [],
      }),
    )
  }),

  http.get(auth('/security/events'), () => HttpResponse.json(ok({ items: [] }))),

  http.post(auth('/request-password-reset'), async () => {
    await delay(600)
    return HttpResponse.json({ status: true, message: 'Si el correo existe, se envió el enlace' })
  }),

  http.post(auth('/reset-password'), async ({ request }) => {
    await delay(600)
    const body = (await request.json()) as { token?: string }
    if (!body.token || body.token === 'invalid') {
      return HttpResponse.json({ code: 'INVALID_TOKEN', message: 'Invalid token' }, { status: 400 })
    }
    return HttpResponse.json({ status: true })
  }),

  // Aceptación de los términos de la propia cuenta.
  http.post(`${API_BASE}/v1/users/me/legal-acceptance`, async ({ request }) => {
    await delay(500)
    const body = (await request.json()) as { accepted?: unknown; consentVersion?: unknown }
    const db = load()
    const user = db.users.find((u) => u.id === db.sessionUserId)
    if (!user) {
      return HttpResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Debes iniciar sesión' } },
        { status: 401 },
      )
    }
    const version = CONSENT_TEXTS.panel_account.version
    if (body.accepted !== true || body.consentVersion !== version) {
      return HttpResponse.json(
        { success: false, error: { code: 'CONFLICT', message: 'El texto se actualizó' } },
        { status: 409 },
      )
    }
    const alreadyAccepted = user.legalPending !== true
    user.legalPending = false
    save(db)
    return HttpResponse.json(
      ok({
        consentVersion: version,
        documentVersion: LEGAL_DOCUMENTS.terms.version,
        alreadyAccepted,
      }),
    )
  }),

  // Dominios del CRM (datos de demostración en memoria).
  // Antes que las de propiedades: `/properties/media` no debe tomarse como `/properties/:id`.
  ...propertyMediaHandlers,
  ...propertyHandlers,
  ...ownerHandlers,
  ...dataRightsHandlers,
  ...importsHandlers,
  // Grupos de WhatsApp (antes de `/inbox/:id` y del hilo de los clientes).
  ...inboxGroupHandlers,
  // Bandeja rica (antes de leads y de `/inbox/:id`).
  ...inboxRichHandlers,
  // Respuesta sugerida por la IA.
  ...inboxSuggestHandlers,
  // CSV y notas (antes de `/leads/:id`).
  ...leadNoteHandlers,
  ...leadHandlers,
  // Citas nuevas (antes de `/appointments/:id`).
  ...appointmentUnseenHandlers,
  // Plan de recordatorios (antes de `/appointments/:id`).
  ...appointmentReminderHandlers,
  ...appointmentHandlers,
  // Dominios de F5.2 (grupo B): dashboard, escalaciones, configuración, facturación, monitor y catálogo.
  ...dashboardHandlers,
  ...dashboardReportsHandlers,
  // Avisos al equipo (resumen diario, demanda y cliente caliente).
  ...teamReportsHandlers,
  ...escalationsHandlers,
  ...settingsHandlers,
  ...usersHandlers,
  ...whatsappHandlers,
  ...whatsappNumberHandlers,
  // Bandeja después de las bandejas de WhatsApp: si ambos declaran `/whatsapp/numbers`, gana el primero.
  ...inboxToolHandlers,
  // Fotos de perfil (retratos SVG generados).
  ...inboxAvatarHandlers,
  ...inboxHandlers,
  ...integrationsHandlers,
  ...voiceHandlers,
  // Mensajes con opciones (menús) y burbujas de ejemplo en la Bandeja.
  ...menusHandlers,
  ...externalSyncHandlers,
  ...automationsHandlers,
  ...excludedHandlers,
  ...apiKeysHandlers,
  ...webhookHandlers,
  ...documentsHandlers,
  ...billingHandlers,
  ...monitorHandlers,
  ...assistantConfigHandlers,
  ...geoHandlers,
  ...publicHandlers,
  ...platformHandlers,
  ...platformAiHandlers,
  ...copilotHandlers,
  ...copilotHistoryHandlers,
]
