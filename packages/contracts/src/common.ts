import { z } from 'zod'

/*
 * Piezas comunes a todos los dominios: identificadores, paginación, dinero, fechas,
 * teléfonos y códigos de error. Convenciones de la API (`/v1/*`):
 *  - JSON en camelCase (los contratos del bot-gateway `/internal/bot/*` conservan snake_case).
 *  - Fechas ISO 8601 con zona (`2026-11-06T15:00:00.000Z`).
 *  - Dinero como número (COP sin decimales en la práctica; la BD guarda NUMERIC(15,2)).
 *  - Listas paginadas: `{ items, total, page, pageSize, totalPages }`.
 */

// ---------------------------------------------------------------------------
// Códigos de error uniformes (`error.code` del sobre `{ success:false, error }`)
// ---------------------------------------------------------------------------

export const ERROR_CODES = [
  /** 400: cuerpo, query o parámetros inválidos (`details` = issues de Zod). */
  'VALIDATION_ERROR',
  /** 400: JSON mal formado u operación imposible en el estado actual. */
  'BAD_REQUEST',
  /** 401: sin sesión / credencial inválida. */
  'UNAUTHORIZED',
  /** 401: correo o contraseña incorrectos. */
  'INVALID_CREDENTIALS',
  /** 403: el rol no permite la acción (incluye RLS 42501). */
  'FORBIDDEN',
  /** 403: usuario desactivado. */
  'ACCOUNT_DISABLED',
  /** 403: `tenant_id` del cuerpo distinto al de la credencial (bot-gateway). */
  'TENANT_MISMATCH',
  /** 409: escritura del bot con el turno ya vencido (la API abandonó el turno; bot-gateway). */
  'TURN_EXPIRED',
  /** 404: recurso inexistente en ESTE tenant (nunca se revela si existe en otro). */
  'NOT_FOUND',
  /** 409: conflicto de unicidad u otro conflicto de negocio. */
  'CONFLICT',
  /** 409: ya existe un usuario con ese correo. */
  'USER_ALREADY_EXISTS',
  /** 409: no se puede quitar/eliminar/desactivar al último administrador. */
  'LAST_ADMIN',
  /** 400: un usuario no puede eliminarse/desactivarse a sí mismo. */
  'CANNOT_MODIFY_SELF',
  /** 409: transición de estado no permitida (p. ej. cerrar una escalación abierta). */
  'INVALID_STATE',
  /** 409: el cupo de la cita ya está ocupado (`details` = { reason, alternatives }). */
  'SLOT_TAKEN',
  /** 409: la hora pedida está fuera de los cupos (horario, anticipación, horizonte o festivo). */
  'SLOT_UNAVAILABLE',
  /** 409: la cita ya se reprogramó el máximo de veces (se escala a un asesor). */
  'RESCHEDULE_LIMIT',
  /**
   * 409: la ventana de mensajería del canal está cerrada (WhatsApp > 24 h desde el último
   * mensaje del cliente). `details` = { action, closesAt } con lo que sí se puede hacer.
   */
  'WINDOW_CLOSED',
  /** 409: el anti-spam bloqueó un envío proactivo (`details` = { reason }). */
  'PROACTIVE_LIMIT',
  /** 409: el número no tiene WhatsApp (chat nuevo: no se creó nada). */
  'NO_WHATSAPP',
  /** 422: la vía de la conversación no permite la acción (mensaje con la explicación). */
  'UNSUPPORTED_BY_PROVIDER',
  /** 409: pasó el plazo de WhatsApp para editar o eliminar para todos. */
  'OUTSIDE_EDIT_WINDOW',
  /** 409: el mensaje aún no tiene id del canal (no se ha enviado). */
  'NOT_DELIVERED',
  /** 502: el proveedor de mensajería no respondió o rechazó la acción o el envío (acción
   * sobre un mensaje; chat nuevo, sin crear nada). Sin detalles del proveedor. */
  'PROVIDER_ERROR',
  /** 409: «Responder con IA» no aplica ahora (ya contestada, pausada, ventana cerrada…). */
  'AI_REPLY_UNAVAILABLE',
  /** 502: «Responder con IA» volvió a fallar; el mensaje dice «La IA no respondió: …». */
  'AI_REPLY_FAILED',
  /** 429: la inmobiliaria llegó al tope diario de respuestas sugeridas por la IA. */
  'AI_SUGGEST_LIMIT',
  /** 502: la IA no pudo preparar la respuesta sugerida (no se gastó el borrador). */
  'AI_SUGGEST_FAILED',
  /** 402: límite del plan alcanzado (`details` = { resource, current, limit }). */
  'PLAN_LIMIT',
  /** 413: archivo o cuerpo demasiado grande. */
  'PAYLOAD_TOO_LARGE',
  /** 415: tipo de archivo no permitido. */
  'UNSUPPORTED_MEDIA_TYPE',
  /**
   * 422: el contenido no se permite en el portal (texto obsceno/sexual). `details` =
   * [{ path: [campo], message }] con los campos a corregir.
   */
  'CONTENT_NOT_ALLOWED',
  /** 429: demasiadas peticiones (`Retry-After` en segundos). */
  'RATE_LIMITED',
  /** 400: contraseña nueva débil (reglas de la política). */
  'PASSWORD_TOO_WEAK',
  /** 400: contraseña nueva común o filtrada. */
  'PASSWORD_COMPROMISED',
  /** 400: el reto anti-bots no se superó (mismo error por cualquier causa). */
  'CAPTCHA_FAILED',
  /** 403: la política exige configurar la verificación en dos pasos antes de continuar. */
  'MFA_SETUP_REQUIRED',
  /** 503: integración externa sin credenciales ("no configurada"). */
  'INTEGRATION_NOT_CONFIGURED',
  /** 502: el proveedor externo falló. */
  'UPSTREAM_ERROR',
  /** 503: dependencia caída (BD, IA). */
  'SERVICE_UNAVAILABLE',
  /** 500: error no controlado. */
  'INTERNAL_ERROR',
] as const

export const errorCodeSchema = z.enum(ERROR_CODES)
export type ErrorCode = z.infer<typeof errorCodeSchema>

/**
 * `details` de un error PLAN_LIMIT (402). `limit: null` nunca ocurre (ilimitado no falla).
 * `reason`: `limit` = se alcanzó el máximo del plan; `subscription` = la suscripción no está
 * activa (Stripe configurado) y no se pueden crear recursos hasta reactivarla.
 */
export const planLimitDetailsSchema = z.object({
  resource: z.enum([
    'properties',
    'users',
    'leadsPerMonth',
    'storageBytes',
    'aiRequestsPerDay',
    // números de WhatsApp vigentes (bandejas) de la inmobiliaria; lo fija la plataforma.
    'whatsappNumbers',
  ]),
  current: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
  reason: z.enum(['limit', 'subscription']).default('limit'),
})
export type PlanLimitDetails = z.input<typeof planLimitDetailsSchema>

/** Un problema de validación en `details` de VALIDATION_ERROR. */
export const validationIssueSchema = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
  code: z.string().optional(),
})
export type ValidationIssue = z.infer<typeof validationIssueSchema>

// ---------------------------------------------------------------------------
// Identificadores y fechas
// ---------------------------------------------------------------------------

export const uuidSchema = z.uuid('Identificador inválido')
export type Uuid = z.infer<typeof uuidSchema>

/** Parámetro de ruta `:id`. */
export const idParamSchema = z.object({ id: uuidSchema })
export type IdParam = z.infer<typeof idParamSchema>

/** Fecha-hora ISO 8601 con zona (`Z` u offset). En respuestas siempre llega así. */
export const isoDateTimeSchema = z.iso.datetime({ offset: true, message: 'Fecha y hora inválida' })

/** Fecha `YYYY-MM-DD`. */
export const isoDateSchema = z.iso.date({ message: 'Fecha inválida (AAAA-MM-DD)' })

/** Hora `HH:MM` (24 h). */
export const timeHHMMSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (HH:MM, 24 horas)')

/** Zona horaria IANA (por defecto America/Bogota). */
export const timezoneSchema = z
  .string()
  .min(1)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('es-CO', { timeZone: tz })
      return true
    } catch {
      return false
    }
  }, 'Zona horaria inválida')
export const DEFAULT_TIMEZONE = 'America/Bogota'

// ---------------------------------------------------------------------------
// Dinero
// ---------------------------------------------------------------------------

/** Máximo de NUMERIC(15,2). */
export const MONEY_MAX = 9_999_999_999_999.99
export const DEFAULT_CURRENCY = 'COP'

/** Monto ≥ 0 con hasta 2 decimales (acepta número o texto numérico, p. ej. desde un form). */
export const moneySchema = z.coerce
  .number({ message: 'Monto inválido' })
  .min(0, 'El monto no puede ser negativo')
  .max(MONEY_MAX, 'Monto demasiado grande')
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'Máximo 2 decimales')

/** Monto > 0. */
export const positiveMoneySchema = moneySchema.refine((n) => n > 0, 'Debe ser mayor que 0')

/** Código de moneda ISO 4217 (COP por defecto). */
export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Moneda inválida (código ISO de 3 letras)')

// ---------------------------------------------------------------------------
// Teléfonos (E.164, Colombia +57 por defecto)
// ---------------------------------------------------------------------------

export const DEFAULT_COUNTRY_CODE = '57'
const E164_RE = /^\+[1-9]\d{7,14}$/

/**
 * Normaliza un teléfono a E.164. Reglas (Colombia por defecto):
 *  - Quita espacios, guiones, puntos y paréntesis; `00` inicial equivale a `+`.
 *  - Con `+` se respeta el indicativo.
 *  - 10 dígitos que empiezan por 3 (móvil) o 60 (fijo) → `+57` + número.
 *  - 12 dígitos que empiezan por `57` → `+` + número.
 *  - Otros dígitos sueltos de 8 a 15 → se asumen con indicativo incluido.
 * Devuelve `null` si no es un número válido.
 */
export function normalizePhone(
  raw: string,
  defaultCountryCode: string = DEFAULT_COUNTRY_CODE,
): string | null {
  let s = raw.trim().replace(/[\s\-.()]/g, '')
  if (s.startsWith('00')) s = `+${s.slice(2)}`
  if (s.startsWith('+')) {
    return E164_RE.test(s) ? s : null
  }
  if (!/^\d+$/.test(s)) return null
  if (defaultCountryCode === '57') {
    if (s.length === 10 && (s.startsWith('3') || s.startsWith('60'))) return `+57${s}`
    if (s.length === 12 && s.startsWith('57')) return `+${s}`
  } else if (s.length <= 10) {
    const candidate = `+${defaultCountryCode}${s.replace(/^0+/, '')}`
    return E164_RE.test(candidate) ? candidate : null
  }
  const candidate = `+${s}`
  return E164_RE.test(candidate) ? candidate : null
}

/** Teléfono que se normaliza a E.164 (+57 por defecto). Salida: `+573001234567`. */
export const phoneE164Schema = z
  .string({ message: 'El teléfono es obligatorio' })
  .trim()
  .min(1, 'El teléfono es obligatorio')
  .transform((v, ctx) => {
    const n = normalizePhone(v)
    if (!n) {
      ctx.addIssue({
        code: 'custom',
        message: 'Número de teléfono inválido. Incluye el indicativo si no es de Colombia',
      })
      return z.NEVER
    }
    return n
  })

// ---------------------------------------------------------------------------
// Texto y utilidades
// ---------------------------------------------------------------------------

/** Texto opcional: `''` se convierte en `null` (útil para formularios). */
export const optionalText = (max = 5000) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max, `Máximo ${max} caracteres`).nullable().optional(),
  )

/** Correo opcional: `''` → `null`. */
export const optionalEmailSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email('Correo electrónico inválido'))
    .nullable()
    .optional(),
)

/** Booleano en query string (`true|false|1|0`). */
export const queryBooleanSchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')

/** Lista separada por comas en query string (`a,b,c`) o repetida. */
export const queryListSchema = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) =>
      typeof v === 'string'
        ? v
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : v,
    z.array(item),
  )

// ---------------------------------------------------------------------------
// Esquemas estrictos: una clave que el contrato no declara es un error, no se descarta
// ---------------------------------------------------------------------------

/** Mensaje del issue `unrecognized_keys`: el cliente envió un campo que el contrato no conoce. */
export const UNRECOGNIZED_KEY_MESSAGE = 'Campo no reconocido'

/** Error de Zod en español para las claves no declaradas (el resto, mensaje por defecto). */
export function unrecognizedKeysError(issue: z.core.$ZodRawIssue): string | undefined {
  if (issue.code !== 'unrecognized_keys') return undefined
  const keys = (issue as { keys?: readonly string[] }).keys ?? []
  return `${UNRECOGNIZED_KEY_MESSAGE}: ${keys.join(', ')}`
}

type ErrorFn = (issue: z.core.$ZodRawIssue) => unknown

/**
 * Copia ESTRICTA del esquema, en profundidad: cada objeto (también dentro de opcionales,
 * nulables, defaults, listas, registros, uniones y pipes/preprocess) rechaza las claves que no
 * declara con `unrecognized_keys` ("Campo no reconocido: x"). Conserva defaults, transformaciones
 * y `refine`. Los objetos que ya declaran qué hacer con lo demás (`looseObject`, `catchall`) y las
 * intersecciones (cada lado no conoce las claves del otro) se dejan como están. No cambia los
 * tipos: solo deja de descartar en silencio lo que el cliente envió de más.
 */
export function strictDeep<T extends z.ZodType>(schema: T): T {
  const s = schema as unknown as z.ZodType & { clone(def: object): z.ZodType }
  const def = s._zod.def as unknown as Record<string, unknown> & { type: string }
  switch (def.type) {
    case 'object': {
      if (def.catchall !== undefined) return schema
      const shape = Object.fromEntries(
        Object.entries(def.shape as Record<string, z.ZodType>).map(([k, v]) => [k, strictDeep(v)]),
      )
      const prev = def.error as ErrorFn | undefined
      const error: ErrorFn = (issue) => unrecognizedKeysError(issue) ?? prev?.(issue)
      return s.clone({ ...def, shape, catchall: z.never(), error }) as unknown as T
    }
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'nonoptional':
    case 'readonly':
    case 'catch':
      return s.clone({ ...def, innerType: strictDeep(def.innerType as z.ZodType) }) as unknown as T
    case 'array':
      return s.clone({ ...def, element: strictDeep(def.element as z.ZodType) }) as unknown as T
    case 'record':
      return s.clone({ ...def, valueType: strictDeep(def.valueType as z.ZodType) }) as unknown as T
    case 'union':
      return s.clone({
        ...def,
        options: (def.options as z.ZodType[]).map((o) => strictDeep(o)),
      }) as unknown as T
    case 'pipe':
      return s.clone({
        ...def,
        in: strictDeep(def.in as z.ZodType),
        out: strictDeep(def.out as z.ZodType),
      }) as unknown as T
    default:
      return schema
  }
}

/** Mensaje de un parche sin ninguna clave. */
export const NOTHING_TO_UPDATE = 'Nada que actualizar'

/**
 * Parámetros del `refine` "el parche trae al menos una clave". Solo se evalúa si no hubo otros
 * errores: con un esquema estricto, un cuerpo que solo trae claves desconocidas responde
 * "Campo no reconocido: x" (y no el engañoso "Nada que actualizar").
 *   z.object({...}).partial().refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
 */
export const NOTHING_TO_UPDATE_CHECK = {
  message: NOTHING_TO_UPDATE,
  when: (payload: z.core.ParsePayload) => payload.issues.length === 0,
}

/** ¿El parche (ya validado) trae al menos una clave? */
export const hasSomeKey = (v: object): boolean => Object.keys(v).length > 0

/**
 * Esquema de PARCHE de un documento: cada clave opcional y SIN su `.default()`.
 * En Zod 4 `.partial()` CONSERVA los defaults: un parche con una sola clave rellenaba las demás
 * con su valor por defecto y pisaba lo guardado. Las validaciones de cada campo deben ir ANTES
 * de su `.default()` (si no, se perderían al quitarlo: aquí se rechaza al cargar el módulo). Los
 * `refine` del objeto no se copian: el documento ya fusionado se valida con el esquema completo.
 * Es ESTRICTO en profundidad (`strictDeep`): una clave que el documento no declara (también
 * dentro de un sub-objeto) es `unrecognized_keys`, no se descarta en silencio.
 */
export function patchSchemaOf<T extends z.ZodObject>(schema: T) {
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => {
      if (!(field instanceof z.ZodDefault)) return [key, z.optional(strictDeep(field))]
      if (field._zod.def.checks?.length) {
        throw new Error(`patchSchemaOf: "${key}" valida después de .default(); muévelo antes`)
      }
      return [key, z.optional(strictDeep(field.removeDefault() as z.ZodType))]
    }),
  )
  return z.strictObject(shape, { error: unrecognizedKeysError }) as unknown as z.ZodType<
    Partial<z.output<T>>,
    Partial<z.input<T>>
  >
}

/** Envoltorio `{ items }` de las listas sin paginar (`GET` que devuelven todo de una vez). */
export const itemsSchema = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item) })
export interface Items<T> {
  items: T[]
}

// ---------------------------------------------------------------------------
// Paginación y orden
// ---------------------------------------------------------------------------

export const PAGE_SIZE_DEFAULT = 20
export const PAGE_SIZE_MAX = 100

/** Query de paginación: `?page=1&pageSize=20` (1-indexado). */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
})
export type PaginationQuery = z.infer<typeof paginationQuerySchema>

export const sortOrderSchema = z.enum(['asc', 'desc'])
export type SortOrder = z.infer<typeof sortOrderSchema>

/** Respuesta paginada genérica. */
export const paginatedSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    totalPages: z.number().int().nonnegative(),
  })

export interface Paginated<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

/** Construye la respuesta paginada (usado por la API). */
export function paginated<T>(items: T[], total: number, q: PaginationQuery): Paginated<T> {
  return {
    items,
    total,
    page: q.page,
    pageSize: q.pageSize,
    totalPages: Math.ceil(total / q.pageSize),
  }
}

/** Resultado de borrado: `{ id, deleted: true }`. */
export const deletedSchema = z.object({ id: z.string(), deleted: z.literal(true) })
export type Deleted = z.infer<typeof deletedSchema>

/** Referencia mínima a un usuario del tenant (asignado, creador...). */
export const userRefSchema = z.object({
  id: uuidSchema,
  fullName: z.string(),
  avatarUrl: z.string().nullable(),
  phone: z.string().nullable().optional(),
})
export type UserRef = z.infer<typeof userRefSchema>
