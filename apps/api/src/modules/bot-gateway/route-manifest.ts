/*
 * LISTA BLANCA de la pasarela del asistente (`/internal/bot/*`). Es la matriz de módulos
 * del «Empleado IA» (docs/arquitectura/ASISTENTE-CONFIGURABLE.md §19): cada ruta declara si LEE
 * o ESCRIBE y sobre qué. `botGatewayRoutes` se niega a arrancar si registra una ruta que no está
 * aquí (o si aquí sobra una), y `tests/modules/bot-gateway/route-manifest.int.test.ts` fija el
 * conjunto exacto: una ruta nueva rompe la prueba hasta declararla y revisarla.
 *
 * Lo que la IA NUNCA puede escribir: propiedades (salvo los contadores de vistas), propietarios,
 * usuarios, configuración ni otros leads/conversaciones. Todo lo que toca un lead exige el turno
 * firmado (`X-Bot-Turn`: tenant + lead + conversación) y queda acotado a ESE lead.
 */

export type BotRouteAccess = 'read' | 'write'

export type BotRouteScope =
  /** Catálogo: solo propiedades ACTIVAS y aprobadas, ubicación aproximada, sin propietario. */
  | 'properties'
  /** Datos públicos de la inmobiliaria (los mismos del portal). */
  | 'tenant_public'
  /**
   * documentos de Conocimiento listos y VISIBLES para el Empleado IA (fragmentos ya
   * filtrados: sin datos privados ni cifras internas).
   */
  | 'knowledge'
  /** Agenda: cupos libres (lectura). */
  | 'agenda'
  /** El lead del turno (sus datos, su contexto, su historial). */
  | 'turn_lead'
  /** La conversación del turno (mensajes, pausa con nota interna). */
  | 'turn_conversation'
  /** Citas del lead del turno. */
  | 'turn_appointments'
  /** Escalaciones del lead del turno. */
  | 'escalations'
  /**
   * Inmuebles mostrados a un lead (`lead_property_views`). ya NO toca `properties`
   * (`view_count` = visitas del portal): el asistente no escribe nada en propiedades.
   */
  | 'property_views'

export interface BotRouteSpec {
  access: BotRouteAccess
  scope: BotRouteScope
  /** Exige `X-Bot-Turn` (sin él, 403 genérico). */
  turn: boolean
}

export const BOT_ROUTES = {
  // ---- LECTURA
  'POST /search-properties': { access: 'read', scope: 'properties', turn: false },
  'POST /get-property': { access: 'read', scope: 'properties', turn: false },
  'POST /get-tenant-info': { access: 'read', scope: 'tenant_public', turn: false },
  'POST /get-tenant-config': { access: 'read', scope: 'tenant_public', turn: false },
  'POST /search-knowledge': { access: 'read', scope: 'knowledge', turn: false },
  'POST /get-owner-availability': { access: 'read', scope: 'agenda', turn: false },
  'POST /get-free-slots': { access: 'read', scope: 'agenda', turn: false },
  'GET /get-lead-context': { access: 'read', scope: 'turn_lead', turn: true },
  'GET /get-appointments': { access: 'read', scope: 'turn_appointments', turn: true },
  'POST /search-history': { access: 'read', scope: 'turn_conversation', turn: true },
  // ---- ESCRITURA
  'POST /update-lead': { access: 'write', scope: 'turn_lead', turn: true },
  'POST /log-conversation': { access: 'write', scope: 'turn_conversation', turn: true },
  'POST /pause-conversation': { access: 'write', scope: 'turn_conversation', turn: true },
  // `marcar_spam` (validado: nunca a quien habla de inmuebles; solo ESTE lead y chat).
  'POST /mark-spam': { access: 'write', scope: 'turn_conversation', turn: true },
  'POST /create-escalation': { access: 'write', scope: 'escalations', turn: true },
  'POST /create-appointment': { access: 'write', scope: 'turn_appointments', turn: true },
  'POST /reschedule-appointment': { access: 'write', scope: 'turn_appointments', turn: true },
  'PATCH /cancel-appointment': { access: 'write', scope: 'turn_appointments', turn: true },
  'POST /confirm-attendance': { access: 'write', scope: 'turn_appointments', turn: true },
  'POST /notify-appointment': { access: 'write', scope: 'turn_appointments', turn: true },
  'POST /log-property-views': { access: 'write', scope: 'property_views', turn: true },
} as const satisfies Record<string, BotRouteSpec>

export type BotRouteKey = keyof typeof BOT_ROUTES

/** Rutas (sin método) que solo leen: siguen respondiendo con un turno vencido (`turnDeadline`). */
export const READ_ONLY_BOT_PATHS: ReadonlySet<string> = new Set(
  Object.entries(BOT_ROUTES)
    .filter(([, spec]) => spec.access === 'read')
    .map(([key]) => key.slice(key.indexOf(' ') + 1)),
)

/**
 * Compara las rutas registradas con la lista blanca. Devuelve lo que falta declarar y lo que
 * sobra (vacío = todo en orden). `routes` viene de `hono.routes` (método + ruta completa).
 */
export function botRouteDrift(
  routes: readonly { method: string; path: string }[],
  basePath = '',
): { undeclared: string[]; missing: string[] } {
  const registered = new Set(
    routes
      .filter((r) => r.method !== 'ALL')
      .map((r) => `${r.method.toUpperCase()} ${r.path.slice(basePath.length) || '/'}`),
  )
  const declared = new Set<string>(Object.keys(BOT_ROUTES))
  return {
    undeclared: [...registered].filter((k) => !declared.has(k)).sort(),
    missing: [...declared].filter((k) => !registered.has(k)).sort(),
  }
}
