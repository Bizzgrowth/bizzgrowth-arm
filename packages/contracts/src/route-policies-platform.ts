import type { PlatformPermission } from './permissions'
import { COPILOT_PLATFORM_ROUTE_POLICIES } from './route-policies-copilot'

/** Clave «MÉTODO /ruta» (misma regla que `routePolicyKey` de route-policies.ts). */
const key = (method: string, pattern: string) => `${method.toUpperCase()} ${pattern}`

/**
 * PERMISO DE CADA RUTA DE LA CONSOLA DE PLATAFORMA (`/platform/*`). Misma regla que /v1:
 * una ruta de /platform sin entrada → la API no arranca (`assertRoutePolicies`), y una entrada
 * sin ruta también. Solo los usuarios de `platform_admins` con 2FA llegan a evaluarse aquí.
 */
export const PLATFORM_ROUTE_POLICIES: Readonly<Record<string, PlatformPermission>> = {
  'GET /platform/me': 'platform:session',
  'GET /platform/overview': 'platform:session',
  // «Modelo para imágenes» del copiloto (route-policies-copilot.ts).
  ...COPILOT_PLATFORM_ROUTE_POLICIES,

  // Solicitudes de inmobiliarias (formulario público, tabla `partner_requests`)
  'GET /platform/partner-requests': 'platform:requests:read',
  'GET /platform/partner-requests/:id': 'platform:requests:read',
  'PATCH /platform/partner-requests/:id': 'platform:requests:manage',
  'POST /platform/partner-requests/:id/approve': 'platform:requests:manage',

  // Inmobiliarias (tenants)
  'GET /platform/tenants': 'platform:tenants:read',
  'GET /platform/tenants/:id': 'platform:tenants:read',
  'PATCH /platform/tenants/:id': 'platform:tenants:manage',
  'POST /platform/tenants/:id/suspend': 'platform:tenants:manage',
  'POST /platform/tenants/:id/reactivate': 'platform:tenants:manage',
  'POST /platform/tenants/:id/resend-invite': 'platform:tenants:manage',

  // Auditoría de acciones de plataforma
  'GET /platform/audit-log': 'platform:audit:read',

  // Moderación de contenido: alertas del filtro (post-moderación) y ocultación manual
  'GET /platform/moderation/alerts/count': 'platform:moderation:read',
  'GET /platform/moderation/properties': 'platform:moderation:read',
  'GET /platform/moderation/properties/:id': 'platform:moderation:read',
  'POST /platform/moderation/properties/:id/decision': 'platform:moderation:manage',
  'GET /platform/moderation/media': 'platform:moderation:read',
  'GET /platform/moderation/media/:id/preview': 'platform:moderation:read',
  'POST /platform/moderation/media/:id/decision': 'platform:moderation:manage',

  // Proveedores de IA de la plataforma: claves cifradas, modelos y saldo en vivo,
  // cadena de respaldo, precios y gasto. Las claves completas nunca vuelven.
  'GET /platform/ai/providers': 'platform:ai:read',
  'PUT /platform/ai/providers/:provider/key': 'platform:ai:manage',
  'DELETE /platform/ai/providers/:provider/key': 'platform:ai:manage',
  'PATCH /platform/ai/providers/:provider': 'platform:ai:manage',
  'GET /platform/ai/providers/:provider/models': 'platform:ai:read',
  'GET /platform/ai/providers/:provider/balance': 'platform:ai:read',
  'POST /platform/ai/providers/:provider/check': 'platform:ai:read',
  'GET /platform/ai/routing': 'platform:ai:read',
  'PUT /platform/ai/routing': 'platform:ai:manage',
  'GET /platform/ai/prices': 'platform:ai:read',
  'PUT /platform/ai/prices': 'platform:ai:manage',
  'GET /platform/ai/spend': 'platform:ai:read',
  'GET /platform/ai/fx-rate': 'platform:ai:read',
  'PUT /platform/ai/fx-rate': 'platform:ai:manage',
  // Avisos cuando la IA falla (destinos de la plataforma y minutos entre avisos)
  'GET /platform/ai/alerts': 'platform:ai:read',
  'PATCH /platform/ai/alerts': 'platform:ai:manage',
  'POST /platform/ai/alerts/targets': 'platform:ai:manage',
  'PATCH /platform/ai/alerts/targets/:id': 'platform:ai:manage',
  'DELETE /platform/ai/alerts/targets/:id': 'platform:ai:manage',
  'POST /platform/ai/alerts/targets/:id/test': 'platform:ai:manage',
  // avisos del servidor (umbrales, avisos abiertos y prueba); los destinos son los de arriba.
  'GET /platform/infra/alerts': 'platform:ai:read',
  'PATCH /platform/infra/alerts': 'platform:ai:manage',
  'POST /platform/infra/alerts/test': 'platform:ai:manage',
}

export function platformRoutePermission(
  method: string,
  pattern: string,
): PlatformPermission | undefined {
  return PLATFORM_ROUTE_POLICIES[key(method, pattern)]
}
