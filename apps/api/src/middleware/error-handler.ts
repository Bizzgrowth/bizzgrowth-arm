import { type ErrorCode, fail } from '@inmobiliaria/contracts'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { ZodError } from 'zod'
import { PG, type PgError, pgErrorOf } from '../db/ops/pg-error'
import { InvalidTenantContextError } from '../db/tenant'
import { AppError } from '../lib/errors'
import type { Logger } from '../lib/logger'
import { zodIssues } from './validate'

/** Mensajes en español para restricciones únicas conocidas (nombre de la restricción → texto). */
const UNIQUE_MESSAGES: Record<string, { code?: ErrorCode; message: string }> = {
  idx_owners_tenant_phone: { message: 'Ya existe un propietario con este teléfono' },
  idx_leads_tenant_phone: { message: 'Ya existe un lead con este teléfono' },
  properties_tenant_code_key: { message: 'Ya existe una propiedad con ese código' },
  excluded_contacts_tenant_id_phone_key: { message: 'Ese contacto ya está excluido' },
  excluded_contacts_tenant_id_contact_hash_key: { message: 'Ese contacto ya está excluido' },
  idx_users_tenant_email: {
    code: 'USER_ALREADY_EXISTS',
    message: 'Ya existe un usuario con ese correo',
  },
  user_email_unique: {
    code: 'USER_ALREADY_EXISTS',
    message: 'Ya existe un usuario con ese correo',
  },
  tenants_slug_key: { message: 'Ese identificador (slug) ya está en uso' },
  idx_escalations_unique_open: {
    message: 'Ya hay una escalación abierta para este lead con el mismo motivo',
  },
  lead_property_views_lead_id_property_id_key: {
    message: 'La propiedad ya está marcada como vista',
  },
  whatsapp_channels_one_default_per_tenant: { message: 'Ya hay un canal de WhatsApp por defecto' },
  whatsapp_channels_provider_external_key: { message: 'Ese canal ya está registrado' },
  integration_settings_tenant_kind_key: { message: 'La integración ya existe' },
}

const PLAN_LIMIT_RE = /l[ií]mite de (propiedades|usuarios|leads)[^(]*\((\d+)\s*\/\s*(\d+)\)/i

interface Mapped {
  status: ContentfulStatusCode
  code: ErrorCode
  message: string
  details?: unknown
}

/** Traduce un error de PostgreSQL a la respuesta uniforme (o undefined si no aplica). */
export function mapPgError(pg: PgError): Mapped | undefined {
  switch (pg.code) {
    case PG.uniqueViolation: {
      const known = pg.constraint_name ? UNIQUE_MESSAGES[pg.constraint_name] : undefined
      return {
        status: 409,
        code: known?.code ?? 'CONFLICT',
        message: known?.message ?? 'El registro ya existe',
      }
    }
    case PG.checkViolation: {
      const m = PLAN_LIMIT_RE.exec(pg.message)
      if (m) {
        const resource = m[1]?.toLowerCase().startsWith('usu')
          ? 'users'
          : m[1]?.toLowerCase().startsWith('lead')
            ? 'leadsPerMonth'
            : 'properties'
        return {
          status: 402,
          code: 'PLAN_LIMIT',
          message: pg.message,
          details: { resource, current: Number(m[2]), limit: Number(m[3]) },
        }
      }
      return {
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Algún valor no está permitido',
      }
    }
    case PG.exclusionViolation:
      // "un cupo, una cita" (el servicio de citas responde antes con alternativas).
      return { status: 409, code: 'SLOT_TAKEN', message: 'Ese horario ya está ocupado' }
    case PG.deadlockDetected:
      // Dos operaciones a la vez sobre lo mismo: PostgreSQL canceló una; reintentar sirve.
      return {
        status: 409,
        code: 'CONFLICT',
        message: 'Otra operación cambió esto al mismo tiempo. Intenta de nuevo',
      }
    case PG.foreignKeyViolation:
      return /update or delete/i.test(pg.message)
        ? {
            status: 409,
            code: 'CONFLICT',
            message: 'No se puede eliminar: hay registros relacionados',
          }
        : { status: 400, code: 'VALIDATION_ERROR', message: 'Referencia a un registro inexistente' }
    case PG.insufficientPrivilege:
    case PG.readOnlyTransaction:
      // RLS (new row violates row-level security policy) o escritura no permitida al rol.
      return {
        status: 403,
        code: 'FORBIDDEN',
        message: 'No tienes permiso para realizar esta acción',
      }
    case '22P02': // invalid_text_representation (p. ej. uuid mal formado)
    case '22007': // invalid_datetime_format
    case '22003': // numeric_value_out_of_range
    case '23502': // not_null_violation
      return { status: 400, code: 'VALIDATION_ERROR', message: 'Datos inválidos' }
    case PG.queryCanceled:
      return {
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'La consulta tardó demasiado; intenta de nuevo',
      }
    default:
      return undefined
  }
}

const HTTP_CODES: Partial<Record<number, ErrorCode>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',
}

/*
 * POLÍTICA DE ERRORES SIN FUGA DE INFORMACIÓN (docs/seguridad/PERMISOS.md §3):
 *  - 404: SIEMPRE el mismo cuerpo, sea una ruta inexistente, un registro inexistente, un
 *    registro de otro tenant o un módulo que el actor no puede ver.
 *  - 403: SIEMPRE el mismo cuerpo (no nombra roles, permisos ni scopes), salvo
 *    ACCOUNT_DISABLED y MFA_SETUP_REQUIRED: describen el estado de la PROPIA sesión (no dan
 *    información sobre recursos, roles ni otros usuarios) y la web los necesita para guiar.
 *  - 401: mismo cuerpo para credencial ausente, inválida, revocada o vencida (fuera de /auth/*,
 *    que es de Better Auth).
 *  - Sin nombres de tablas/restricciones, stack traces, versiones ni ecos del cuerpo.
 */
export const GENERIC_NOT_FOUND = fail('NOT_FOUND', 'Recurso no encontrado')
export const GENERIC_FORBIDDEN = fail('FORBIDDEN', 'No tienes permiso para esta acción')
export const GENERIC_UNAUTHORIZED = fail(
  'UNAUTHORIZED',
  'Debes iniciar sesión o usar una credencial válida',
)

/** 403 que describen la propia sesión y pueden mostrarse tal cual. */
const SELF_STATE_CODES: ReadonlySet<ErrorCode> = new Set(['ACCOUNT_DISABLED', 'MFA_SETUP_REQUIRED'])

/** Cuerpo final de un error: normaliza 401/403/404 a sus cuerpos genéricos. */
function respond(
  c: Context,
  status: ContentfulStatusCode,
  code: ErrorCode,
  message: string,
  details?: unknown,
) {
  if (status === 404) return c.json(GENERIC_NOT_FOUND, 404)
  const isAuthRoute = c.req.path.startsWith('/auth/')
  if (status === 403 && !SELF_STATE_CODES.has(code) && !isAuthRoute) {
    return c.json(GENERIC_FORBIDDEN, 403)
  }
  if (status === 401 && !isAuthRoute) return c.json(GENERIC_UNAUTHORIZED, 401)
  return c.json(fail(code, message, details), status)
}

/** Nombre con forma de variable de entorno (`EVOLUTION_API_URL`, `STRIPE_WEBHOOK_SECRET`…). */
const ENV_NAME_RE = /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/
const ENV_PARENTHESIS_RE = /\s*\([^)]*\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b[^)]*\)/g

const GENERIC_5XX: Partial<Record<ErrorCode, string>> = {
  INTEGRATION_NOT_CONFIGURED: 'Esta función no está configurada en el servidor',
  UPSTREAM_ERROR: 'Un servicio externo falló. Intenta de nuevo',
  SERVICE_UNAVAILABLE: 'Servicio no disponible. Intenta de nuevo',
}

/**
 * SEC-43: el mensaje de un 5xx propio llega al usuario sin detalles del servidor. Se quitan los
 * nombres de variables de entorno (entre paréntesis o sueltos → mensaje genérico del código) y,
 * en los fallos de proveedores (`UPSTREAM_ERROR`), lo que venga tras `:` (la respuesta del
 * proveedor). El mensaje completo queda en el log.
 */
export function publicServerErrorMessage(code: ErrorCode, message: string): string {
  if (code === 'INTERNAL_ERROR') return 'Error interno del servidor'
  let text = message.replace(ENV_PARENTHESIS_RE, '').trim()
  if (code === 'UPSTREAM_ERROR') text = (text.split(':')[0] ?? '').trim()
  if (!text || ENV_NAME_RE.test(text)) return GENERIC_5XX[code] ?? 'Error interno del servidor'
  return text
}

/** Convierte cualquier error en `{ success:false, error:{ code, message, details? } }`. */
export function errorHandler(logger: Logger) {
  return (err: Error, c: Context) => {
    const requestId = c.get('requestId') as string | undefined
    if (err instanceof AppError) {
      if (err.status >= 500) {
        logger.error({ err, requestId }, err.message)
        const message = publicServerErrorMessage(err.code, err.message)
        return respond(c, err.status, err.code, message, err.details)
      }
      return respond(c, err.status, err.code, err.message, err.details)
    }
    if (err instanceof ZodError) {
      return c.json(fail('VALIDATION_ERROR', 'Datos inválidos', zodIssues(err)), 400)
    }
    if (err instanceof HTTPException) {
      const code = HTTP_CODES[err.status] ?? 'BAD_REQUEST'
      const message =
        err.status === 400 && /json/i.test(err.message) ? 'JSON mal formado' : err.message
      return respond(c, err.status as ContentfulStatusCode, code, message || 'Petición inválida')
    }
    if (err instanceof InvalidTenantContextError) {
      return respond(c, 401, 'UNAUTHORIZED', 'Sesión inválida')
    }
    const pg = pgErrorOf(err)
    if (pg) {
      const mapped = mapPgError(pg)
      if (mapped) {
        logger.debug(
          { requestId, pgCode: pg.code, constraint: pg.constraint_name },
          'error de BD traducido',
        )
        return respond(c, mapped.status, mapped.code, mapped.message, mapped.details)
      }
    }
    logger.error({ err, requestId }, 'error no controlado')
    return c.json(fail('INTERNAL_ERROR', 'Error interno del servidor'), 500)
  }
}

/** Ruta inexistente: el mismo cuerpo que cualquier otro 404. */
export function notFoundHandler(c: Context) {
  return c.json(GENERIC_NOT_FOUND, 404)
}
