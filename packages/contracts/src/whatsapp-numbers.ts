import { z } from 'zod'
import { isoDateTimeSchema, phoneE164Schema, uuidSchema } from './common'
import { WHATSAPP_CHANNEL_STATUSES, WHATSAPP_PROVIDERS } from './enums'
import { channelStatusSchema } from './whatsapp'

/*
 * Números de WhatsApp = BANDEJAS (docs/arquitectura/CANALES-Y-BANDEJA.md §2–§5).
 * Cada número (E.164, único en la plataforma entre los no archivados) es una bandeja; cada
 * bandeja tiene VÍAS (una por proveedor: Evolution/QR, Meta Cloud API, Twilio) y UNA sola activa
 * para enviar. El mismo número por otra vía se une a la bandeja existente (sin duplicar
 * conversaciones, leads ni historial). Lectura: `whatsapp:read` (admin, asesor y solo lectura,
 * sin datos técnicos ni secretos). Todo lo demás: `whatsapp:manage` (admin).
 *
 *   GET    /v1/whatsapp/overview                                  → WhatsappOverview
 *   GET    /v1/whatsapp/numbers?archived=true|false               → { items: WhatsappNumber[] }
 *   POST   /v1/whatsapp/numbers              NumberCreateInput    → 201 NumberConnectResult (bandeja nueva por QR)
 *   GET    /v1/whatsapp/numbers/:id                               → WhatsappNumber
 *   PATCH  /v1/whatsapp/numbers/:id          NumberUpdateInput    → WhatsappNumber
 *   DELETE /v1/whatsapp/numbers/:id          { confirm: true }    → NumberDeleteResult (BORRAR o ARCHIVAR)
 *   POST   /v1/whatsapp/numbers/:id/connect  NumberQrConnectInput → NumberConnectResult (CONECTAR / reconectar por QR)
 *   POST   /v1/whatsapp/numbers/:id/active-route  ActiveRouteInput → WhatsappNumber (ELEGIR vía activa)
 *   GET    /v1/whatsapp/numbers/:id/routes/:routeId/status        → RouteStatus (QR vigente mientras vincula)
 *   POST   /v1/whatsapp/numbers/:id/routes/:routeId/unlink        → RouteStatus (DESVINCULAR)
 *   DELETE /v1/whatsapp/numbers/:id/routes/:routeId { confirm }   → NumberDeleteResult (BORRAR la vía)
 *   POST   /v1/whatsapp/meta/discover        MetaDiscoverInput    → MetaDiscovery ("pega el token")
 *   POST   /v1/whatsapp/meta/connect         MetaNumberConnectInput → NumberConnectResult
 *   POST   /v1/whatsapp/meta/embedded-signup MetaEmbeddedSignupInput → NumberConnectResult
 *   GET    /v1/whatsapp/numbers/:id/routes/:routeId/templates     → MetaTemplatesState (Meta)
 *   POST   /v1/whatsapp/numbers/:id/routes/:routeId/templates/sync → MetaTemplatesState (crea las que faltan)
 *
 * Reglas (las tres acciones son DISTINTAS):
 *  - CONECTAR: crea/reutiliza la vía y la vincula (QR o token de Meta).
 *  - DESVINCULAR: cierra la sesión de ESA vía (Evolution `logout`; Meta deja de recibir). La
 *    bandeja, sus conversaciones, leads e historial se CONSERVAN; volver a conectar el MISMO
 *    número reutiliza la bandeja y sigue todo. Otro número en esa bandeja → `number_mismatch`.
 *  - BORRAR (solo admin, `confirm: true`): la VÍA se elimina (también en el proveedor); la
 *    BANDEJA se borra solo si nunca tuvo número ni vía conectada; si tiene historial se ARCHIVA
 *    (`outcome: 'archived'`): sale del límite, sus vías se retiran y los datos quedan. Nunca se
 *    borran conversaciones, mensajes ni leads. Conectar de nuevo ese número la desarchiva.
 *
 * Errores: límite de números → 402 `PLAN_LIMIT` (`details.resource = 'whatsappNumbers'`);
 * número de otra inmobiliaria → 409 `CONFLICT` con `details.reason = 'number_unavailable'` y un
 * mensaje genérico (no revela cuál); QR de otro número en la bandeja → 409 `number_mismatch`.
 */

export const NUMBER_STATES = ['pending', 'connected', 'disconnected', 'archived'] as const
export type NumberState = (typeof NUMBER_STATES)[number]

export const NUMBER_STATE_LABELS: Record<NumberState, string> = {
  pending: 'Esperando vincular',
  connected: 'Conectado',
  disconnected: 'Desconectado',
  archived: 'Archivado',
}

/** Motivos de conflicto (409 CONFLICT, `details.reason`). */
export const NUMBER_CONFLICT_REASONS = [
  'number_unavailable',
  'number_mismatch',
  'route_exists',
] as const
export type NumberConflictReason = (typeof NUMBER_CONFLICT_REASONS)[number]

/** Mensaje genérico (idéntico para QR y Meta) cuando el número está en otra inmobiliaria. */
export const NUMBER_UNAVAILABLE_MESSAGE = 'Este número ya está conectado en otra cuenta'

/** Máximo de celulares de prueba por número (modo prueba). */
export const TEST_CONTACTS_MAX = 10
/** Límite de números que la plataforma puede fijar por inmobiliaria. */
export const WHATSAPP_NUMBERS_LIMIT_MAX = 50

export const whatsappRouteSchema = z.object({
  /** Id de la vía (fila de `whatsapp_channels`; el mismo de `/v1/whatsapp/channels/:id`). */
  id: uuidSchema,
  provider: z.enum(WHATSAPP_PROVIDERS),
  status: z.enum(WHATSAPP_CHANNEL_STATUSES),
  /** Es la vía por la que SALEN los mensajes del número. */
  active: z.boolean(),
  connectedAt: isoDateTimeSchema.nullable(),
  /** SEC-40: vía Evolution conectada antes del token por instancia; hay que reconectarla. */
  requiresReconnect: z.boolean(),
  /** Meta: calidad del número (`GREEN|YELLOW|RED`), si Meta la informó. */
  qualityRating: z.string().nullable(),
  /** Solo admin (redactado para los demás roles). */
  externalId: z.string().nullable(),
  lastError: z.string().nullable(),
  /**
   * QR: envía pero no recibe (ni mensajes ni confirmaciones) desde esta hora y reiniciarla
   * no lo arregló; se resuelve volviendo a vincular el QR. null = recibe normal. La ven todos.
   */
  receptionLostSince: isoDateTimeSchema.nullable(),
  /**
   * la vía se CAYÓ (estaba conectada y se desconectó sola) desde esta hora y ya se avisó al
   * equipo; null = conectada o desconectada a mano. El panel muestra el aviso a todos.
   */
  downSince: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
})
export type WhatsappRoute = z.infer<typeof whatsappRouteSchema>

export const whatsappNumberSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  /** null mientras una bandeja nueva por QR no se escanea. */
  phoneE164: z.string().nullable(),
  isDefault: z.boolean(),
  state: z.enum(NUMBER_STATES),
  archivedAt: isoDateTimeSchema.nullable(),
  activeRouteId: uuidSchema.nullable(),
  /** Hay dos vías conectadas y falta confirmar cuál envía ("¿qué vía usar?"). */
  routeChoiceNeeded: z.boolean(),
  /** Modo prueba: el asistente solo responde a `testContacts` (los demás quedan en la bandeja). */
  testMode: z.boolean(),
  /** Celulares del equipo para el modo prueba (solo admin; vacío para los demás roles). */
  testContacts: z.array(z.string()),
  /** Evolution nuevo: sin mensajes proactivos hasta esta fecha (calentamiento). */
  warmupUntil: isoDateTimeSchema.nullable(),
  switchedAt: isoDateTimeSchema.nullable(),
  lastError: z.string().nullable(),
  routes: z.array(whatsappRouteSchema),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type WhatsappNumber = z.infer<typeof whatsappNumberSchema>

export const numberListQuerySchema = z.object({
  /** `true` = solo archivados; por defecto solo los vigentes. */
  archived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
})
export type NumberListQuery = z.infer<typeof numberListQuerySchema>

export const numberRouteParamSchema = z.object({ id: uuidSchema, routeId: uuidSchema })

const numberName = z.string().trim().min(1).max(80)

/** Bandeja nueva por QR (Evolution): crea el número provisional + su vía y devuelve el QR. */
export const numberCreateSchema = z.object({
  name: numberName.optional(),
  /** Vincular con código de 8 caracteres en lugar de QR. */
  pairingPhone: phoneE164Schema.optional(),
})
export type NumberCreateInput = z.infer<typeof numberCreateSchema>

export const numberQrConnectSchema = z.object({
  pairingPhone: phoneE164Schema.optional(),
})
export type NumberQrConnectInput = z.infer<typeof numberQrConnectSchema>

export const numberUpdateSchema = z
  .object({
    name: numberName,
    isDefault: z.literal(true),
    testMode: z.boolean(),
    testContacts: z.array(phoneE164Schema).max(TEST_CONTACTS_MAX),
    // Protección de número nuevo (solo QR): 7 días sin mensajes proactivos. La activa o quita
    // el admin; el sistema no puede saber la antigüedad de un número y nunca la pone solo.
    newNumberProtection: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nada que actualizar')
export type NumberUpdateInput = z.infer<typeof numberUpdateSchema>

/** Confirmación explícita de borrar (la web muestra el diálogo con las consecuencias). */
export const confirmDeleteSchema = z.object({
  confirm: z.literal(true, 'Confirma que quieres borrar'),
})
export type ConfirmDeleteInput = z.infer<typeof confirmDeleteSchema>

export const numberDeleteResultSchema = z.object({
  id: uuidSchema,
  /** `deleted` = ya no existe; `archived` = se conservó con su historial. */
  outcome: z.enum(['deleted', 'archived']),
})
export type NumberDeleteResult = z.infer<typeof numberDeleteResultSchema>

export const activeRouteSchema = z.object({
  routeId: uuidSchema,
  /** Además desvincula la otra vía (la que deja de ser activa). */
  disconnectOther: z.boolean().default(false),
})
export type ActiveRouteInput = z.infer<typeof activeRouteSchema>

export const routeStatusSchema = channelStatusSchema.extend({
  numberId: uuidSchema,
  requiresReconnect: z.boolean(),
})
export type RouteStatus = z.infer<typeof routeStatusSchema>

export const numberConnectResultSchema = z.object({
  number: whatsappNumberSchema,
  route: routeStatusSchema,
})
export type NumberConnectResult = z.infer<typeof numberConnectResultSchema>

// --- Meta Cloud API: "pega el token" y Embedded Signup -------------------------------------

const graphId = z
  .string()
  .trim()
  .regex(/^\d{5,30}$/, 'Identificador de Meta inválido')
const accessToken = z.string().trim().min(20, 'Token de acceso inválido').max(1000)

export const metaDiscoverSchema = z.object({ accessToken })
export type MetaDiscoverInput = z.infer<typeof metaDiscoverSchema>

/** Disponibilidad de un número descubierto para ESTA inmobiliaria. */
export const META_NUMBER_AVAILABILITY = ['new', 'joins', 'connected', 'unavailable'] as const

export const metaDiscoveredNumberSchema = z.object({
  wabaId: z.string(),
  wabaName: z.string().nullable(),
  phoneNumberId: z.string(),
  phoneE164: z.string().nullable(),
  verifiedName: z.string().nullable(),
  qualityRating: z.string().nullable(),
  /** Meta lo informa sin registrar en la Cloud API: hay que enviar el PIN de dos pasos. */
  needsRegistration: z.boolean(),
  /**
   * `new` = bandeja nueva · `joins` = se une a una bandeja existente (`numberId`, por otra vía) ·
   * `connected` = ya está conectado por Meta aquí · `unavailable` = en otra cuenta (genérico).
   */
  availability: z.enum(META_NUMBER_AVAILABILITY),
  numberId: uuidSchema.nullable(),
  /** Proveedor de la vía activa de la bandeja existente (para "¿cuál usar?"). */
  activeProvider: z.enum(WHATSAPP_PROVIDERS).nullable(),
})
export type MetaDiscoveredNumber = z.infer<typeof metaDiscoveredNumberSchema>

export const metaDiscoverySchema = z.object({
  /** false = sin META_APP_ID/SECRET: la web pide WABA y phone_number_id a mano. */
  discovery: z.boolean(),
  numbers: z.array(metaDiscoveredNumberSchema),
})
export type MetaDiscovery = z.infer<typeof metaDiscoverySchema>

export const metaNumberConnectSchema = z.object({
  accessToken,
  wabaId: graphId,
  phoneNumberId: graphId,
  /** Solo si la app NO es la de la plataforma (si no, META_APP_SECRET). */
  appSecret: z.string().trim().min(8).max(200).optional(),
  /** PIN de verificación en dos pasos (6 dígitos) si el número no está registrado; no se guarda. */
  pin: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'El PIN tiene 6 dígitos')
    .optional(),
  name: numberName.optional(),
  /** Si se une a una bandeja con otra vía conectada: dejar esta como activa. */
  makeActive: z.boolean().default(false),
})
export type MetaNumberConnectInput = z.infer<typeof metaNumberConnectSchema>

export const metaEmbeddedSignupSchema = z.object({
  code: z.string().trim().min(10).max(2000),
  wabaId: graphId,
  phoneNumberId: graphId,
  pin: metaNumberConnectSchema.shape.pin,
  name: numberName.optional(),
  makeActive: z.boolean().default(false),
})
export type MetaEmbeddedSignupInput = z.infer<typeof metaEmbeddedSignupSchema>

// --- Plantillas de Meta (estado visible) ----------------------------------------------------

export const META_TEMPLATE_STATUSES = [
  'approved',
  'pending',
  'rejected',
  'paused',
  'disabled',
  'missing',
] as const

export const metaTemplateStateSchema = z.object({
  name: z.string(),
  category: z.string(),
  language: z.string(),
  status: z.enum(META_TEMPLATE_STATUSES),
  /** Motivo de rechazo o pausa que informó Meta. */
  reason: z.string().nullable(),
})

export const metaTemplatesStateSchema = z.object({
  routeId: uuidSchema,
  language: z.string(),
  checkedAt: isoDateTimeSchema.nullable(),
  templates: z.array(metaTemplateStateSchema),
})
export type MetaTemplatesState = z.infer<typeof metaTemplatesStateSchema>

// --- Resumen para la pantalla de canales ----------------------------------------------------

export const whatsappOverviewSchema = z.object({
  /** Límite de números vigentes (no archivados) que fijó la plataforma para esta inmobiliaria. */
  numbersLimit: z.number().int().positive(),
  numbersUsed: z.number().int().nonnegative(),
  evolution: z.object({ configured: z.boolean() }),
  meta: z.object({
    /** "Pega el token" descubre WABA y números (META_APP_ID + META_APP_SECRET). */
    discovery: z.boolean(),
    /** Botón "Conectar con Facebook" (Embedded Signup): solo con META_APP_ID y META_WA_CONFIG_ID. */
    embeddedSignup: z.object({ appId: z.string(), configId: z.string() }).nullable(),
  }),
})
export type WhatsappOverview = z.infer<typeof whatsappOverviewSchema>
