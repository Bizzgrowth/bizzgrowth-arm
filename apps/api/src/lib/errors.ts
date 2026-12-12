import type { ErrorCode, PlanLimitDetails } from '@inmobiliaria/contracts'

export type ErrorStatus =
  | 400
  | 401
  | 402
  | 403
  | 404
  | 409
  | 413
  | 415
  | 422
  | 429
  | 500
  | 502
  | 503

/** Error de dominio con código estable y estado HTTP; lo traduce el manejador global. */
export class AppError extends Error {
  constructor(
    public readonly status: ErrorStatus,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message)
    this.name = 'AppError'
  }
}

/** Atajos con mensajes en español para los casos frecuentes. */
export const errors = {
  validation: (message = 'Datos inválidos', details?: unknown) =>
    new AppError(400, 'VALIDATION_ERROR', message, details),
  badRequest: (message: string, details?: unknown) =>
    new AppError(400, 'BAD_REQUEST', message, details),
  /** 401: fuera de /auth/* el manejador global responde siempre el cuerpo genérico. */
  unauthorized: (message = 'Debes iniciar sesión') => new AppError(401, 'UNAUTHORIZED', message),
  /** 403: el manejador global responde SIEMPRE el cuerpo genérico (el mensaje es solo para logs). */
  forbidden: (message = 'No tienes permiso para esta acción') =>
    new AppError(403, 'FORBIDDEN', message),
  /** 404: el manejador global responde SIEMPRE el cuerpo genérico (`what` es solo para logs). */
  notFound: (what = 'Recurso') => new AppError(404, 'NOT_FOUND', `${what} no encontrado`),
  conflict: (message: string, details?: unknown) => new AppError(409, 'CONFLICT', message, details),
  invalidState: (message: string) => new AppError(409, 'INVALID_STATE', message),
  planLimit: (message: string, details: PlanLimitDetails) =>
    new AppError(402, 'PLAN_LIMIT', message, details),
  notConfigured: (what: string) =>
    new AppError(503, 'INTEGRATION_NOT_CONFIGURED', `${what} no está configurado`),
} as const
