import type { UserRole } from './enums'

/*
 * MATRIZ DE PERMISOS — fuente ÚNICA de verdad (ver docs/seguridad/PERMISOS.md).
 *
 * La consumen:
 *  - la API: `authorizeRoute` (cada ruta de /v1 declara su permiso en `route-policies.ts`) y la
 *    redacción de campos por actor (`FIELD_POLICY` + `redactFields`);
 *  - la web: menús, rutas, pestañas, botones y campos (`roleHasPermission`, `canSee`);
 *  - los tests: el test exhaustivo ruta × actor de la API y los tests de UI por rol.
 *
 * Modelo: permiso = `<recurso>:<acción>`; cada recurso tiene uno de VISIBILIDAD
 * (`RESOURCE_VISIBILITY`). Política de errores sin fuga de información:
 *  - el actor NO ve el recurso (no tiene su permiso de visibilidad) → 404 genérico, idéntico al
 *    de una ruta o un registro inexistente (como si no existiera);
 *  - el actor ve el recurso pero no puede hacer la acción → 403 genérico (sin nombrar roles
 *    ni el permiso que falta);
 *  - registros de otro tenant → 404 genérico (RLS + servicio).
 *
 * Actores: los 3 roles de usuario, las API keys (`read` actúa como read_only y `write` como
 * agent, SOLO dentro de `PUBLIC_API_OPERATIONS`), el servicio de IA (M2M, `/internal/bot/*`,
 * credencial propia por tenant) y el público anónimo (catálogo, SEO, webhooks firmados).
 */

export const RESOURCES = [
  'session',
  'dashboard',
  'properties',
  'owners',
  'leads',
  'conversations',
  'escalations',
  'appointments',
  'documents',
  'excluded_contacts',
  'team',
  'profile',
  'settings',
  'billing',
  'whatsapp',
  'automations',
  'api_keys',
  'audit',
  'integrations',
  'monitor',
  // importación masiva de propiedades, propietarios y leads (CSV/Excel).
  'imports',
  // asistente configurable (nodos, versiones, publicar). Solo admin.
  'assistant',
] as const
export type Resource = (typeof RESOURCES)[number]

export const PERMISSIONS = [
  'session:read',
  'dashboard:read',
  'dashboard:chat',
  'properties:read',
  'properties:write',
  'properties:delete',
  'owners:read',
  'owners:write',
  'leads:read',
  'leads:write',
  'leads:delete',
  'leads:export', // TODOS los datos de un titular (respuesta a una consulta). Solo admin.
  'leads:export_list', // el listado de leads (filtros activos) en CSV. Admin y asesor.
  'conversations:read',
  'conversations:write',
  // ver lo eliminado (original de lo borrado/editado y lo oculto «para mí») y restaurarlo.
  'conversations:moderate',
  'escalations:read',
  'escalations:manage',
  'appointments:read',
  'appointments:write',
  'documents:read',
  'documents:write',
  'excluded_contacts:read',
  'excluded_contacts:write',
  'team:read',
  'team:manage',
  'profile:read',
  'profile:write',
  'settings:read',
  'settings:manage',
  'billing:read',
  'billing:manage',
  'whatsapp:read',
  'whatsapp:manage',
  'automations:read',
  'automations:manage',
  'api_keys:manage',
  'audit:read',
  'integrations:manage',
  'monitor:view',
  'imports:manage', // importar en bloque (mismos roles que crean propiedades, propietarios y leads).
  // ver y editar la configuración del asistente (borrador, publicar, versiones). Solo admin.
  'assistant:configure',
] as const

// Sin Zod en este archivo: la web lo usa en el bundle inicial (guardas y menús). El esquema
// `permissionSchema` vive en `auth.ts` (su único uso) y el barril lo sigue exportando.
export type Permission = (typeof PERMISSIONS)[number]

/** Permiso que hace VISIBLE cada recurso (sin él: 404 en la API y nada en la UI). */
export const RESOURCE_VISIBILITY: Record<Resource, Permission> = {
  session: 'session:read',
  dashboard: 'dashboard:read',
  properties: 'properties:read',
  owners: 'owners:read',
  leads: 'leads:read',
  conversations: 'conversations:read',
  escalations: 'escalations:read',
  appointments: 'appointments:read',
  documents: 'documents:read',
  excluded_contacts: 'excluded_contacts:read',
  team: 'team:read',
  profile: 'profile:read',
  settings: 'settings:read',
  billing: 'billing:read',
  whatsapp: 'whatsapp:read',
  automations: 'automations:read',
  api_keys: 'api_keys:manage',
  audit: 'audit:read',
  integrations: 'integrations:manage',
  monitor: 'monitor:view',
  imports: 'imports:manage',
  assistant: 'assistant:configure',
}

/** Etiquetas en español (documentación y UI). */
export const RESOURCE_LABELS: Record<Resource, string> = {
  session: 'Sesión e identidad',
  dashboard: 'Dashboard y chat IA',
  properties: 'Propiedades y multimedia',
  owners: 'Propietarios y horarios',
  leads: 'Leads',
  conversations: 'Conversaciones y mensajes',
  escalations: 'Escalaciones',
  appointments: 'Citas',
  documents: 'Documentos del Empleado IA',
  excluded_contacts: 'Contactos excluidos',
  team: 'Equipo (directorio)',
  profile: 'Mi perfil',
  settings: 'Configuración de la inmobiliaria',
  billing: 'Facturación',
  whatsapp: 'Canales de mensajería (WhatsApp, Instagram, Messenger)',
  automations: 'Automatizaciones',
  api_keys: 'API keys',
  audit: 'Auditoría',
  integrations: 'Integraciones',
  monitor: 'Monitor',
  imports: 'Importación masiva (CSV/Excel)',
  assistant: 'Empleado IA (configuración)',
}

const AGENT_PERMISSIONS: readonly Permission[] = [
  'session:read',
  'dashboard:read',
  'dashboard:chat',
  'properties:read',
  'properties:write',
  'owners:read',
  'owners:write',
  'leads:read',
  'leads:write',
  'leads:export_list',
  'conversations:read',
  'conversations:write',
  'escalations:read',
  'escalations:manage',
  'appointments:read',
  'appointments:write',
  'documents:read',
  'documents:write',
  'excluded_contacts:read',
  'excluded_contacts:write',
  'team:read',
  'profile:read',
  'profile:write',
  'settings:read',
  'whatsapp:read',
  'imports:manage',
]

/**
 * read_only: consulta de la operación (sin configuración, documentos, contactos excluidos,
 * facturación ni administración). Escribe SOLO su historial personal del chat IA y la aceptación
 * de los términos de su propia cuenta (`POST /v1/users/me/legal-acceptance`).
 * Ve los contactos (teléfono/correo) enmascarados: ver `FIELD_POLICY`.
 */
const READ_ONLY_PERMISSIONS: readonly Permission[] = [
  'session:read',
  'dashboard:read',
  'dashboard:chat',
  'properties:read',
  'owners:read',
  'leads:read',
  'conversations:read',
  'escalations:read',
  'appointments:read',
  'team:read',
  'profile:read',
  // ve el estado de los números de WhatsApp (bandejas), sin datos técnicos ni secretos.
  'whatsapp:read',
]

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  admin: PERMISSIONS,
  agent: AGENT_PERMISSIONS,
  read_only: READ_ONLY_PERMISSIONS,
}

/** ¿El rol tiene el permiso? */
export function roleHasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission)
}

/** Recurso al que pertenece un permiso (`properties:write` → `properties`). */
export function permissionResource(permission: Permission): Resource {
  return permission.slice(0, permission.indexOf(':')) as Resource
}

/** ¿El rol VE el recurso? (si no, la API responde 404 y la UI no lo muestra). */
export function roleCanSee(role: UserRole, resource: Resource): boolean {
  return roleHasPermission(role, RESOURCE_VISIBILITY[resource])
}

/**
 * Decisión de autorización de una acción, con la política de errores sin fuga:
 * `allow`, `hidden` (→ 404 genérico) o `forbidden` (→ 403 genérico).
 */
export type AccessDecision = 'allow' | 'hidden' | 'forbidden'

export function decideAccess(role: UserRole, permission: Permission): AccessDecision {
  if (!roleCanSee(role, permissionResource(permission))) return 'hidden'
  return roleHasPermission(role, permission) ? 'allow' : 'forbidden'
}

// ---------------------------------------------------------------------------------------------
// Actores (incluye los que no son roles de usuario) — para la documentación y el test exhaustivo
// ---------------------------------------------------------------------------------------------

export const ACTORS = [
  'admin',
  'agent',
  'read_only',
  'api_key_read',
  'api_key_write',
  'bot',
  'anonymous',
] as const
export type Actor = (typeof ACTORS)[number]

export const ACTOR_LABELS: Record<Actor, string> = {
  admin: 'Administrador',
  agent: 'Asesor',
  read_only: 'Solo lectura',
  api_key_read: 'API key (read)',
  api_key_write: 'API key (write)',
  bot: 'Servicio IA (M2M)',
  anonymous: 'Público sin sesión',
}

/** Rol efectivo de una API key según sus scopes (nunca admin). */
export function apiKeyEffectiveRole(scopes: readonly string[]): UserRole {
  return scopes.includes('write') || scopes.includes('*') ? 'agent' : 'read_only'
}

/** Recurso de cada evento en tiempo real (`lead.created` → leads): quien no lo ve no lo recibe. */
const EVENT_RESOURCE: Readonly<Record<string, Resource>> = {
  appointment: 'appointments',
  assistant: 'assistant',
  conversation: 'conversations',
  message: 'conversations',
  document: 'documents',
  escalation: 'escalations',
  lead: 'leads',
  property: 'properties',
  whatsapp: 'whatsapp',
}

export function realtimeEventResource(type: string): Resource | null {
  return EVENT_RESOURCE[type.slice(0, type.indexOf('.'))] ?? null
}

// ---------------------------------------------------------------------------------------------
// Campos por actor (minimización, ISO/IEC 27001 A.8.12) — la API redacta las respuestas
// ---------------------------------------------------------------------------------------------

/**
 * Regla de un campo: `mask_phone` (+57•••••••67), `mask_email` (c•••@•••), `null`, `empty_string`
 * o `empty_list`; por NOMBRE de clave, en cualquier nivel del JSON y en los eventos en vivo.
 */
export type FieldRule = 'mask_phone' | 'mask_email' | 'null' | 'empty_string' | 'empty_list'

/** Recurso de la ruta, o `*` = cualquier recurso (incluye eventos en tiempo real). */
export type FieldPolicyScope = Resource | '*'

/** Campos técnicos de canales/bandejas que solo ve quien los administra (`whatsapp:manage`). */
const WHATSAPP_TECHNICAL_FIELDS: Readonly<Record<string, FieldRule>> = {
  webhookUrl: 'empty_string',
  sharedWebhookUrl: 'null',
  externalId: 'null',
  lastError: 'null',
  testContacts: 'empty_list',
  // motivo del último fallo al renovar el token de Instagram (`token.refreshError`).
  refreshError: 'null',
}

/**
 * Política de campos: `[ámbito][rol] = { clave: regla }`. Lo que no aparece se ve completo.
 * Las API keys reciben además SOLO los campos del esquema de respuesta de su operación pública
 * (`PUBLIC_API_OPERATIONS[].response`): lo que no esté en el contrato se descarta.
 */
export const FIELD_POLICY: Partial<
  Record<FieldPolicyScope, Partial<Record<UserRole, Readonly<Record<string, FieldRule>>>>>
> = {
  '*': {
    // Datos de contacto de leads, propietarios y del equipo.
    read_only: {
      phone: 'mask_phone',
      phoneNumber: 'mask_phone',
      email: 'mask_email',
      // `@usuario` de Instagram del lead: dato de contacto, como el teléfono.
      channelHandle: 'null',
      contactPhones: 'empty_list',
    },
  },
  leads: {
    // evidencia de autorizaciones (`/v1/leads/:id/consents`): la IP y el navegador del
    // titular son datos personales; solo lectura ve la autorización sin ellos.
    read_only: { ip: 'null', userAgent: 'null' },
  },
  dashboard: { read_only: { avatarUrl: 'null' } }, // foto del contacto, como en la Bandeja
  conversations: {
    // la foto del contacto es dato de contacto (sin ella, `/v1/inbox/:id/avatar` → 404).
    read_only: { avatarUrl: 'null', picture: 'null' },
  },
  settings: {
    // Las instrucciones del asistente son de quien lo configura
    // (`assistant:configure`); el asesor ve la configuración general sin ellas.
    agent: { botPrompt: 'null' },
  },
  whatsapp: {
    // Detalles técnicos del canal y celulares de prueba: solo quien lo administra (el
    // asesor y solo lectura ven el estado de las bandejas sin esto).
    agent: WHATSAPP_TECHNICAL_FIELDS,
    read_only: WHATSAPP_TECHNICAL_FIELDS,
  },
}

/** Carácter de relleno de los valores enmascarados (la UI lo detecta con `isRedacted`). */
export const REDACTION_CHAR = '•'

export function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, '')
  if (digits.length < 4) return REDACTION_CHAR.repeat(4)
  const prefix = value.trim().startsWith('+') ? `+${digits.slice(0, 2)}` : ''
  return `${prefix}${REDACTION_CHAR.repeat(6)}${digits.slice(-2)}`
}

export function maskEmail(value: string): string {
  const first = value.trim().charAt(0)
  return `${first || REDACTION_CHAR}${REDACTION_CHAR.repeat(3)}@${REDACTION_CHAR.repeat(3)}`
}

/** ¿El valor fue enmascarado por la API? (para ocultar acciones de contacto en la UI). */
export function isRedacted(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.includes(REDACTION_CHAR.repeat(3))
}

function applyRule(rule: FieldRule, value: unknown): unknown {
  switch (rule) {
    case 'mask_phone':
      return typeof value === 'string' && value ? maskPhone(value) : value
    case 'mask_email':
      return typeof value === 'string' && value ? maskEmail(value) : value
    case 'null':
      return null
    case 'empty_string':
      return typeof value === 'string' ? '' : value
    case 'empty_list':
      return Array.isArray(value) ? [] : value
  }
}

/** Reglas efectivas para un rol en un recurso (las de `*` + las del recurso). */
export function fieldRulesFor(
  role: UserRole,
  resource: Resource | null,
): Readonly<Record<string, FieldRule>> | null {
  const global = FIELD_POLICY['*']?.[role]
  const specific = resource ? FIELD_POLICY[resource]?.[role] : undefined
  if (!global && !specific) return null
  return { ...global, ...specific }
}

/** Aplica las reglas a un JSON (copia profunda; no muta la entrada). */
export function redactFields<T>(value: T, rules: Readonly<Record<string, FieldRule>>): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        const rule = rules[k]
        out[k] = rule ? applyRule(rule, child) : walk(child)
      }
      return out
    }
    return v
  }
  return walk(value) as T
}

/** Teléfonos internacionales (+57 300 123 4567) y móviles colombianos (300 123 4567). */
const PHONE_IN_TEXT = /\+\d[\d\s-]{7,16}\d|\b3\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/g
const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g
/** Columnas de contacto en filas de consultas libres (chat text-to-SQL). */
const CONTACT_COLUMN = /phone|tel[eé]fono|celular|whatsapp|e-?mail|correo/i

/**
 * Enmascara teléfonos y correos dentro de TEXTO libre (respuestas del chat IA del dashboard
 * para read_only, donde no hay nombres de campo fijos).
 */
export function redactContactText(text: string): string {
  return text
    .replace(EMAIL_IN_TEXT, (m) => maskEmail(m))
    .replace(PHONE_IN_TEXT, (m) => maskPhone(m))
}

/** Enmascara las columnas de contacto y el texto de una fila de consulta libre. */
export function redactContactRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    if (typeof v !== 'string') out[k] = v
    else if (CONTACT_COLUMN.test(k)) out[k] = /@/.test(v) ? maskEmail(v) : v ? maskPhone(v) : v
    else out[k] = redactContactText(v)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Plataforma: superadministración de Bizzgrowth ARM, SEPARADA de los roles de inmobiliaria
// ---------------------------------------------------------------------------------------------

/**
 * Roles de PLATAFORMA (no son roles de un tenant): viven en `platform_admins` (usuario de Better
 * Auth, sin `tenant_id`) y se asignan SOLO por la CLI del servidor
 * (`npm run plataforma:admin -- --email …`), nunca por la API. Exigen 2FA activa.
 * Las rutas son `/platform/*` (grupo externo `platform`, ver `PLATFORM_ROUTE_POLICIES`): para
 * cualquier otro actor (anónimo, usuario de inmobiliaria de cualquier rol, API key) responden el
 * 404 genérico, idéntico al de una ruta inexistente.
 */
export const PLATFORM_ROLES = ['superadmin'] as const
export type PlatformRole = (typeof PLATFORM_ROLES)[number]

export const PLATFORM_PERMISSIONS = [
  'platform:session',
  'platform:requests:read',
  'platform:requests:manage',
  'platform:tenants:read',
  'platform:tenants:manage',
  'platform:audit:read',
  'platform:moderation:read',
  'platform:moderation:manage',
  'platform:ai:read',
  'platform:ai:manage',
] as const
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number]

export const PLATFORM_PERMISSION_LABELS: Record<PlatformPermission, string> = {
  'platform:session': 'Sesión de plataforma',
  'platform:requests:read': 'Ver solicitudes de inmobiliarias',
  'platform:requests:manage': 'Gestionar solicitudes (estado, notas, aprobar y crear)',
  'platform:tenants:read': 'Ver inmobiliarias y sus conteos',
  'platform:tenants:manage': 'Suspender/reactivar inmobiliarias y su catálogo en el portal',
  'platform:audit:read': 'Ver la auditoría de acciones de plataforma',
  'platform:moderation:read': 'Ver las alertas de moderación (propiedades, fotos y videos)',
  'platform:moderation:manage':
    'Marcar alertas como revisadas y ocultar o volver a mostrar contenido',
  'platform:ai:read':
    'Ver los proveedores de IA, su saldo, sus modelos, la cadena de respaldo y el gasto',
  'platform:ai:manage':
    'Poner o quitar claves de IA, elegir la cadena de respaldo y editar precios',
}

export const PLATFORM_ROLE_LABELS: Record<PlatformRole, string> = {
  superadmin: 'Superadministrador de plataforma',
}

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  superadmin: PLATFORM_PERMISSIONS,
}

export function platformRoleHasPermission(
  role: PlatformRole,
  permission: PlatformPermission,
): boolean {
  return PLATFORM_ROLE_PERMISSIONS[role].includes(permission)
}
