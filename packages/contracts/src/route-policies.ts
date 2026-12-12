import type { Permission } from './permissions'
import { COPILOT_ROUTE_POLICIES } from './route-policies-copilot'
import { INBOX_ROUTE_POLICIES } from './route-policies-inbox'
import { VOICE_ROUTE_POLICIES } from './route-policies-voice'

/*
 * PERMISO DE CADA RUTA de la API (parte de la matriz de `permissions.ts`).
 *
 * Clave: `<MÉTODO> <patrón de Hono>` exactamente como queda registrada la ruta (`app.routes`).
 * La API (middleware `authorizeRoute`) busca aquí el permiso de la ruta que va a responder:
 *  - ruta de /v1 SIN entrada → la API NO arranca (`assertRoutePolicies`) y el test falla;
 *  - API keys: además la ruta debe estar en `PUBLIC_API_OPERATIONS` (si no → 404 genérico).
 * Las rutas fuera de /v1 se declaran por grupo en `EXTERNAL_ROUTE_GROUPS` (público, Better Auth,
 * webhooks firmados y bot-gateway M2M), cada grupo con su propio mecanismo de autenticación.
 */
export const API_ROUTE_POLICIES: Readonly<Record<string, Permission>> = {
  // Sesión
  'GET /v1/events': 'session:read',
  'GET /v1/whoami': 'session:read',
  // Propiedades y multimedia
  'GET /v1/properties': 'properties:read',
  'POST /v1/properties': 'properties:write',
  // tope de fotos que se pueden elegir para el asistente (lo lee quien ve el formulario).
  'GET /v1/properties/assistant-media-limit': 'properties:read',
  'GET /v1/properties/:id': 'properties:read',
  'PATCH /v1/properties/:id': 'properties:write',
  'DELETE /v1/properties/:id': 'properties:delete',
  'GET /v1/properties/:id/stats': 'properties:read',
  'POST /v1/properties/:id/duplicate': 'properties:write',
  'POST /v1/properties/:id/views': 'properties:write',
  'POST /v1/properties/extract': 'properties:write',
  'GET /v1/properties/media': 'properties:read',
  'POST /v1/properties/media': 'properties:write',
  'POST /v1/properties/media/complete': 'properties:write',
  'POST /v1/properties/media/:id/retry': 'properties:write',
  // Vista previa privada de un archivo en revisión/rechazado (el público no existe).
  'GET /v1/properties/media/:id/preview': 'properties:read',
  'DELETE /v1/properties/media/:id': 'properties:write',
  'GET /v1/properties/media/uploads': 'properties:write',
  'HEAD /v1/properties/media/uploads': 'properties:write',
  'POST /v1/properties/media/uploads': 'properties:write',
  'PATCH /v1/properties/media/uploads': 'properties:write',
  'DELETE /v1/properties/media/uploads': 'properties:write',
  'OPTIONS /v1/properties/media/uploads': 'properties:write',
  'GET /v1/properties/media/uploads/:uploadId': 'properties:write',
  'HEAD /v1/properties/media/uploads/:uploadId': 'properties:write',
  'POST /v1/properties/media/uploads/:uploadId': 'properties:write',
  'PATCH /v1/properties/media/uploads/:uploadId': 'properties:write',
  'DELETE /v1/properties/media/uploads/:uploadId': 'properties:write',
  'OPTIONS /v1/properties/media/uploads/:uploadId': 'properties:write',

  // Propietarios
  'GET /v1/owners': 'owners:read',
  'POST /v1/owners': 'owners:write',
  'GET /v1/owners/:id': 'owners:read',
  'PATCH /v1/owners/:id': 'owners:write',
  'DELETE /v1/owners/:id': 'owners:write',
  'GET /v1/owners/:id/availability': 'owners:read',
  'PUT /v1/owners/:id/availability': 'owners:write',
  'GET /v1/properties/:id/owner-availability': 'owners:read',

  // Mapas: geocodificación y lugares cercanos para quien ve propiedades.
  'GET /v1/geo/search': 'properties:read',
  'GET /v1/geo/reverse': 'properties:read',
  'GET /v1/geo/nearby': 'properties:read',
  'GET /v1/geo/area': 'properties:read',

  // Leads
  'GET /v1/leads': 'leads:read',
  'GET /v1/leads/board': 'leads:read',
  // CSV del listado con los filtros activos (admin y asesor; auditado).
  'GET /v1/leads/export': 'leads:export_list',
  'POST /v1/leads': 'leads:write',
  'GET /v1/leads/:id': 'leads:read',
  'GET /v1/leads/:id/avatar': 'leads:read',
  'PATCH /v1/leads/:id': 'leads:write',
  'PATCH /v1/leads/:id/status': 'leads:write',
  'DELETE /v1/leads/:id': 'leads:delete',
  'POST /v1/leads/:id/bot/pause': 'leads:write',
  'POST /v1/leads/:id/bot/resume': 'leads:write',
  'GET /v1/leads/:id/property-views': 'leads:read',
  'POST /v1/leads/:id/property-views': 'leads:write',
  'DELETE /v1/leads/:id/property-views/:propertyId': 'leads:write',
  // Fusión manual entre canales (borra el lead fusionado: mismo permiso que borrar).
  'POST /v1/leads/:id/merge/preview': 'leads:delete',
  'POST /v1/leads/:id/merge': 'leads:delete',
  'GET /v1/leads/:id/merges': 'leads:read',
  // notas del equipo con autor y fecha (borrar: su autor o un administrador).
  'GET /v1/leads/:id/notes': 'leads:read',
  'POST /v1/leads/:id/notes': 'leads:write',
  'DELETE /v1/leads/:id/notes/:noteId': 'leads:write',
  // validar un cliente del portal y confirmar/descartar cierres sugeridos por el asistente.
  'POST /v1/leads/:id/verify': 'leads:write',
  'POST /v1/leads/:id/close-suggestion/confirm': 'leads:write',
  'POST /v1/leads/:id/close-suggestion/dismiss': 'leads:write',
  // evidencia de las autorizaciones de datos del lead (IP oculta a solo lectura).
  'GET /v1/leads/:id/consents': 'leads:read',
  // derechos de los titulares (Ley 1581): solicitudes, exportación y supresión.
  'GET /v1/leads/:id/data-requests': 'leads:read',
  'POST /v1/leads/:id/data-requests': 'leads:write',
  'GET /v1/leads/:id/export': 'leads:export',
  'POST /v1/leads/:id/suppress': 'leads:delete',
  'GET /v1/data-requests': 'leads:read',
  'POST /v1/data-requests/:id/extend': 'leads:write',
  'POST /v1/data-requests/:id/close': 'leads:write',

  // Conversaciones
  'GET /v1/leads/:id/conversations': 'conversations:read',
  'GET /v1/conversations/:id': 'conversations:read',
  'PATCH /v1/conversations/:id': 'conversations:write',
  'POST /v1/conversations/:id/bot/pause': 'conversations:write',
  'POST /v1/conversations/:id/bot/resume': 'conversations:write',
  'GET /v1/conversations/:id/messages': 'conversations:read',
  'POST /v1/conversations/:id/messages': 'conversations:write',
  'GET /v1/conversations/:id/messages/:messageId/delivery': 'conversations:read',
  // bandeja de conversaciones (CANALES-Y-BANDEJA.md §6). Marcar leído es estado PERSONAL
  // (también solo lectura); tomar/soltar y la plantilla de reapertura son de quien responde.
  'GET /v1/inbox': 'conversations:read',
  'GET /v1/inbox/counts': 'conversations:read',
  'GET /v1/inbox/:id': 'conversations:read',
  'POST /v1/conversations/:id/read': 'conversations:read',
  'POST /v1/conversations/:id/take': 'conversations:write',
  'POST /v1/conversations/:id/release': 'conversations:write',
  'POST /v1/conversations/:id/template': 'conversations:write',
  ...INBOX_ROUTE_POLICIES,
  ...VOICE_ROUTE_POLICIES,
  ...COPILOT_ROUTE_POLICIES,
  // importación masiva (CSV/Excel). El servicio exige además `<entidad>:write`.
  'GET /v1/imports': 'imports:manage',
  'POST /v1/imports': 'imports:manage',
  'GET /v1/imports/templates/:entity': 'imports:manage',
  'GET /v1/imports/:id': 'imports:manage',
  'POST /v1/imports/:id/preview': 'imports:manage',
  'POST /v1/imports/:id/confirm': 'imports:manage',
  'POST /v1/imports/:id/cancel': 'imports:manage',
  'GET /v1/imports/:id/rejections': 'imports:manage',

  // Escalaciones
  'GET /v1/escalations': 'escalations:read',
  'POST /v1/escalations': 'escalations:manage',
  'GET /v1/escalations/:id': 'escalations:read',
  'PATCH /v1/escalations/:id': 'escalations:manage',
  'POST /v1/escalations/:id/assign': 'escalations:manage',
  'POST /v1/escalations/:id/resolve': 'escalations:manage',
  'POST /v1/escalations/:id/close': 'escalations:manage',
  'POST /v1/escalations/:id/reopen': 'escalations:manage',
  'POST /v1/escalations/:id/notes': 'escalations:manage',
  'GET /v1/escalations/:id/attachments': 'escalations:read',
  'POST /v1/escalations/:id/attachments': 'escalations:manage',
  'DELETE /v1/escalations/:id/attachments/:attachmentId': 'escalations:manage',

  // Citas
  'GET /v1/appointments': 'appointments:read',
  'GET /v1/appointments/calendar': 'appointments:read',
  'GET /v1/appointments/owner-availability': 'appointments:read',
  // cupos libres (propietario ∩ asesor − citas − bloqueos − festivos) y reprogramar.
  'GET /v1/appointments/free-slots': 'appointments:read',
  // citas nuevas de cada persona (contador del menú) y su marca «visto hasta».
  'GET /v1/appointments/unseen': 'appointments:read',
  'POST /v1/appointments/seen': 'appointments:read',
  'POST /v1/appointments': 'appointments:write',
  'GET /v1/appointments/:id': 'appointments:read',
  // plan de recordatorios de la cita (misma visibilidad que el detalle).
  'GET /v1/appointments/:id/reminders': 'appointments:read',
  'PATCH /v1/appointments/:id': 'appointments:write',
  'POST /v1/appointments/:id/confirm': 'appointments:write',
  'POST /v1/appointments/:id/complete': 'appointments:write',
  'POST /v1/appointments/:id/no-show': 'appointments:write',
  'POST /v1/appointments/:id/cancel': 'appointments:write',
  'POST /v1/appointments/:id/escalate': 'appointments:write',
  'POST /v1/appointments/:id/approval': 'appointments:write',
  'POST /v1/appointments/:id/reschedule': 'appointments:write',

  // Documentos del asistente (RAG)
  'GET /v1/documents': 'documents:read',
  'GET /v1/documents/:id': 'documents:read',
  'POST /v1/documents': 'documents:write',
  'POST /v1/documents/:id/reprocess': 'documents:write',
  'PATCH /v1/documents/:id': 'documents:write',
  'DELETE /v1/documents/:id': 'documents:write',

  // Contactos excluidos
  'GET /v1/excluded-contacts': 'excluded_contacts:read',
  'POST /v1/excluded-contacts': 'excluded_contacts:write',
  'DELETE /v1/excluded-contacts/:id': 'excluded_contacts:write',

  // Equipo y perfil propio
  'GET /v1/users': 'team:read',
  'GET /v1/users/:id': 'team:read',
  'POST /v1/users/invite': 'team:manage',
  'PATCH /v1/users/:id': 'team:manage',
  'POST /v1/users/:id/resend-invite': 'team:manage',
  'POST /v1/users/:id/deactivate': 'team:manage',
  'POST /v1/users/:id/activate': 'team:manage',
  'DELETE /v1/users/:id': 'team:manage',
  'PATCH /v1/users/me': 'profile:write',
  'POST /v1/users/me/avatar': 'profile:write',
  'DELETE /v1/users/me/avatar': 'profile:write',
  // aceptar los términos de la PROPIA cuenta. Todo rol con sesión (también solo lectura,
  // que no edita su perfil): solo escribe la evidencia de quien la envía (nunca con API key).
  'POST /v1/users/me/legal-acceptance': 'profile:read',
  // franjas y bloqueos de agenda de cada asesor (el admin las gestiona; el asesor, las suyas).
  'GET /v1/team/:id/availability': 'team:read',
  'PUT /v1/team/:id/availability': 'team:manage',
  'POST /v1/team/:id/blocks': 'team:manage',
  'DELETE /v1/team/:id/blocks/:blockId': 'team:manage',
  'GET /v1/profile/availability': 'profile:read',
  'PUT /v1/profile/availability': 'profile:write',
  // agenda configurable (horarios de visita por inmueble o proyecto, fechas especiales y
  // vista combinada de lo que puede ofrecer el asistente).
  'GET /v1/agenda/visit-schedules': 'properties:read',
  'POST /v1/agenda/visit-schedules': 'properties:write',
  'PUT /v1/agenda/visit-schedules/:id': 'properties:write',
  'DELETE /v1/agenda/visit-schedules/:id': 'properties:write',
  'PUT /v1/properties/:id/visit-schedule': 'properties:write',
  'GET /v1/agenda/special-dates': 'appointments:read',
  'PUT /v1/agenda/special-dates/:date': 'settings:manage',
  'DELETE /v1/agenda/special-dates/:date': 'settings:manage',
  'GET /v1/agenda/preview': 'appointments:read',
  'POST /v1/profile/blocks': 'profile:write',
  'DELETE /v1/profile/blocks/:blockId': 'profile:write',

  // Configuración de la inmobiliaria
  'GET /v1/tenant': 'settings:read',
  'PATCH /v1/tenant': 'settings:manage',
  'POST /v1/tenant/logo': 'settings:manage',
  'DELETE /v1/tenant/logo': 'settings:manage',
  // avisos «la IA no pudo responder» a destinos de la inmobiliaria (solo su admin).
  'GET /v1/tenant/ai-alerts': 'settings:manage',
  'POST /v1/tenant/ai-alerts/targets': 'settings:manage',
  'PATCH /v1/tenant/ai-alerts/targets/:id': 'settings:manage',
  'DELETE /v1/tenant/ai-alerts/targets/:id': 'settings:manage',
  'POST /v1/tenant/ai-alerts/targets/:id/test': 'settings:manage',
  'GET /v1/tenant/ai-alerts/groups': 'settings:manage',
  // Resumen diario, demanda insatisfecha y cliente caliente (avisos al equipo).
  'GET /v1/team-reports/settings': 'settings:manage',
  'PUT /v1/team-reports/settings': 'settings:manage',
  'POST /v1/team-reports/preview': 'settings:manage',
  // generar instrucciones del asistente es configurarlo (mismo permiso que el módulo).
  'POST /v1/tenant/bot-prompt/generate': 'assistant:configure',
  // asistente configurable (solo admin; resto de actores → 404 como si no existiera).
  'GET /v1/assistant': 'assistant:configure',
  'PUT /v1/assistant/draft': 'assistant:configure',
  'PATCH /v1/assistant/draft/nodes/:node': 'assistant:configure',
  'POST /v1/assistant/draft/discard': 'assistant:configure',
  'POST /v1/assistant/publish': 'assistant:configure',
  'GET /v1/assistant/versions': 'assistant:configure',
  'GET /v1/assistant/versions/:id': 'assistant:configure',
  'POST /v1/assistant/versions/:id/restore': 'assistant:configure',
  // Probar antes de publicar (modo prueba: nada se envía ni se guarda) y probar la búsqueda.
  'POST /v1/assistant/test-chat': 'assistant:configure',
  'POST /v1/assistant/test-chat/reset': 'assistant:configure',
  'POST /v1/assistant/knowledge/search-test': 'assistant:configure',
  // consumo de la IA por mes (tokens, turnos, contingencias) de la inmobiliaria.
  'GET /v1/assistant/usage': 'assistant:configure',

  // Dashboard
  'GET /v1/dashboard/stats': 'dashboard:read',
  // reportes por asesor y período (administrador: todos; asesor: los suyos; solo lectura: totales).
  'GET /v1/dashboard/reports': 'dashboard:read',
  // lo que piden los clientes y no hay (agregado, sin datos personales).
  'GET /v1/team-reports/demand': 'dashboard:read',
  'POST /v1/dashboard/chat': 'dashboard:chat',
  'GET /v1/dashboard/chat/history': 'dashboard:chat',
  'DELETE /v1/dashboard/chat/history': 'dashboard:chat',

  // Facturación
  'GET /v1/billing': 'billing:read',
  'GET /v1/billing/plans': 'billing:read',
  'POST /v1/billing/checkout': 'billing:manage',
  'POST /v1/billing/portal': 'billing:manage',

  // WhatsApp (QR/estado y plantillas: solo quien administra el canal)
  'GET /v1/whatsapp/channels': 'whatsapp:read',
  'POST /v1/whatsapp/channels': 'whatsapp:manage',
  'PATCH /v1/whatsapp/channels/:id': 'whatsapp:manage',
  'DELETE /v1/whatsapp/channels/:id': 'whatsapp:manage',
  'POST /v1/whatsapp/channels/:id/default': 'whatsapp:manage',
  'POST /v1/whatsapp/channels/:id/connect': 'whatsapp:manage',
  'GET /v1/whatsapp/channels/:id/status': 'whatsapp:manage',
  'POST /v1/whatsapp/channels/:id/disconnect': 'whatsapp:manage',
  'GET /v1/whatsapp/channels/:id/templates': 'whatsapp:manage',
  'PUT /v1/whatsapp/channels/:id/templates': 'whatsapp:manage',
  'POST /v1/whatsapp/channels/:id/test': 'whatsapp:manage',
  // bandejas (números) y sus vías. Ver el estado: todos los roles (sin datos técnicos ni
  // secretos). CONECTAR, DESVINCULAR, BORRAR y ELEGIR vía: solo admin (rutas distintas).
  'GET /v1/whatsapp/overview': 'whatsapp:read',
  'GET /v1/whatsapp/numbers': 'whatsapp:read',
  'GET /v1/whatsapp/numbers/:id': 'whatsapp:read',
  'POST /v1/whatsapp/numbers': 'whatsapp:manage',
  'PATCH /v1/whatsapp/numbers/:id': 'whatsapp:manage',
  'DELETE /v1/whatsapp/numbers/:id': 'whatsapp:manage',
  'POST /v1/whatsapp/numbers/:id/connect': 'whatsapp:manage',
  'POST /v1/whatsapp/numbers/:id/active-route': 'whatsapp:manage',
  'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': 'whatsapp:manage',
  'POST /v1/whatsapp/numbers/:id/routes/:routeId/unlink': 'whatsapp:manage',
  'DELETE /v1/whatsapp/numbers/:id/routes/:routeId': 'whatsapp:manage',
  'GET /v1/whatsapp/numbers/:id/routes/:routeId/templates': 'whatsapp:manage',
  'POST /v1/whatsapp/numbers/:id/routes/:routeId/templates/sync': 'whatsapp:manage',
  'POST /v1/whatsapp/meta/discover': 'whatsapp:manage',
  'POST /v1/whatsapp/meta/connect': 'whatsapp:manage',
  'POST /v1/whatsapp/meta/embedded-signup': 'whatsapp:manage',
  // Canales de mensajería (WhatsApp, Instagram, Messenger): mismos permisos que WhatsApp.
  'GET /v1/channels': 'whatsapp:read',
  'POST /v1/channels': 'whatsapp:manage',
  'PATCH /v1/channels/:id': 'whatsapp:manage',
  'DELETE /v1/channels/:id': 'whatsapp:manage',
  'POST /v1/channels/:id/connect': 'whatsapp:manage',
  'GET /v1/channels/:id/status': 'whatsapp:manage',
  'POST /v1/channels/:id/verify': 'whatsapp:manage',
  'POST /v1/channels/:id/disconnect': 'whatsapp:manage',

  // Automatizaciones
  'GET /v1/automations': 'automations:read',
  'PATCH /v1/automations/:type': 'automations:manage',
  'PUT /v1/automations/:type': 'automations:manage',

  // API keys
  'GET /v1/api-keys': 'api_keys:manage',
  'POST /v1/api-keys': 'api_keys:manage',
  'PATCH /v1/api-keys/:id': 'api_keys:manage',
  'POST /v1/api-keys/:id/rotate': 'api_keys:manage',
  'POST /v1/api-keys/:id/revoke': 'api_keys:manage',
  'DELETE /v1/api-keys/:id': 'api_keys:manage',
  // Webhooks salientes: mismos permisos que las API keys (solo admin).
  'GET /v1/webhook-endpoints': 'api_keys:manage',
  'POST /v1/webhook-endpoints': 'api_keys:manage',
  'GET /v1/webhook-endpoints/:id': 'api_keys:manage',
  'PATCH /v1/webhook-endpoints/:id': 'api_keys:manage',
  'DELETE /v1/webhook-endpoints/:id': 'api_keys:manage',
  'POST /v1/webhook-endpoints/:id/rotate-secret': 'api_keys:manage',
  'POST /v1/webhook-endpoints/:id/test': 'api_keys:manage',
  'GET /v1/webhook-endpoints/:id/deliveries': 'api_keys:manage',
  'POST /v1/webhook-endpoints/:id/deliveries/:deliveryId/retry': 'api_keys:manage',

  // Auditoría
  'GET /v1/audit-log': 'audit:read',
  // todas las autorizaciones de datos del tenant (leads y usuarios), solo admin.
  'GET /v1/consents': 'audit:read',

  // Integraciones
  'GET /v1/integrations': 'integrations:manage',
  'GET /v1/integrations/:kind': 'integrations:manage',
  'PUT /v1/integrations/:kind': 'integrations:manage',
  'POST /v1/integrations/:kind/test': 'integrations:manage',
  'DELETE /v1/integrations/:kind': 'integrations:manage',
  // sincronización con Wasi/Notion (resumen, "Publicar todo", estado y "Sincronizar ahora").
  'GET /v1/integrations/:kind/sync': 'integrations:manage',
  'POST /v1/integrations/:kind/sync': 'integrations:manage',
  'GET /v1/integrations/sync/properties/:id': 'integrations:manage',
  'POST /v1/integrations/sync/properties/:id': 'integrations:manage',

  // Monitor
  'GET /v1/monitor/process-logs': 'monitor:view',
  'GET /v1/monitor/test-runs': 'monitor:view',
  'GET /v1/monitor/tool-health': 'monitor:view',
  'POST /v1/monitor/chat': 'monitor:view',
  'POST /v1/monitor/chat/reset': 'monitor:view',
}

/** Cómo se autentica un grupo de rutas fuera de /v1 (no usa sesión ni API key). */
export type ExternalAccess =
  /** Sin credencial: salud, catálogo público, SEO, archivos públicos y documento OpenAPI. */
  | 'public'
  /** Better Auth (inicio de sesión, restablecer contraseña, registro, `/auth/me`). */
  | 'auth'
  /** Webhooks de proveedores: firma HMAC / token del proveedor por canal. */
  | 'webhook'
  /** Servicio de IA (M2M): `Authorization: Bearer` del bot por tenant (`/internal/bot/*`). */
  | 'bot'
  /**
   * vigilancia del servidor (`/internal/infra/*`): `Authorization: Bearer <API_SERVICE_KEY>`,
   * solo por la red interna (Caddy bloquea `/api/internal*`); `scripts/vigilar.sh` la llama con
   * `docker exec` dentro del contenedor de la API.
   */
  | 'infra'
  /**
   * Consola de plataforma: sesión de un usuario de `platform_admins` con 2FA activa;
   * cada ruta declara su permiso en `PLATFORM_ROUTE_POLICIES`. Cualquier otro actor → 404.
   */
  | 'platform'

export interface ExternalRouteGroup {
  /** Prefijo de la ruta (o la ruta exacta si `exact`). */
  path: string
  exact?: boolean
  access: ExternalAccess
  description: string
}

export const EXTERNAL_ROUTE_GROUPS: readonly ExternalRouteGroup[] = [
  { path: '/health', exact: true, access: 'public', description: 'Salud (sin versión)' },
  {
    path: '/media/',
    access: 'public',
    description: 'Archivos públicos por clave no adivinable (fotos, videos, logos)',
  },
  { path: '/auth/', access: 'auth', description: 'Better Auth y registro de inmobiliaria' },
  { path: '/public/', access: 'public', description: 'Catálogo público por inmobiliaria' },
  { path: '/seo/', access: 'public', description: 'Metadatos SEO del catálogo' },
  { path: '/webhooks/', access: 'webhook', description: 'Webhooks firmados (Stripe, WhatsApp)' },
  { path: '/internal/bot/', access: 'bot', description: 'Bot-gateway del servicio de IA (M2M)' },
  {
    path: '/internal/infra/',
    access: 'infra',
    description: 'Reporte de la vigilancia del servidor (M2M, solo red interna)',
  },
  {
    path: '/platform/',
    access: 'platform',
    description:
      'Consola de plataforma (superadministración): `platform_admins` + 2FA; resto de actores → 404',
  },
  {
    path: '/v1/openapi.json',
    exact: true,
    access: 'public',
    description: 'Documento OpenAPI de la API pública',
  },
]

/** Grupo externo al que pertenece una ruta (o null si es de /v1 con sesión/API key). */
export function externalRouteGroup(path: string): ExternalRouteGroup | null {
  return (
    EXTERNAL_ROUTE_GROUPS.find((g) => (g.exact ? path === g.path : path.startsWith(g.path))) ?? null
  )
}

/** Clave de la tabla para un método + patrón registrado. */
export function routePolicyKey(method: string, pattern: string): string {
  return `${method.toUpperCase()} ${pattern}`
}

/** Permiso declarado para la ruta (o undefined si falta → la API no arranca). */
export function routePermission(method: string, pattern: string): Permission | undefined {
  return API_ROUTE_POLICIES[routePolicyKey(method, pattern)]
}

// Consola de plataforma (`/platform/*`): en su propio archivo por tamaño.
export { PLATFORM_ROUTE_POLICIES, platformRoutePermission } from './route-policies-platform'
