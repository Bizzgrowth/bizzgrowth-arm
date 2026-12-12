import type { Context } from 'hono'
import type { AppEnv, AuthContext, RequestDb } from '../context'
import type { Logger } from './logger'

/**
 * Lo que un servicio necesita de la petición, sin depender de Hono: usuario/tenant, acceso a
 * datos con RLS, logger e IP. Las rutas lo arman con `scopeOf(c)` y lo pasan al servicio.
 */
export interface Scope {
  auth: AuthContext
  db: RequestDb
  log: Logger
  clientIp: string
}

export function scopeOf(c: Context<AppEnv>): Scope {
  return { auth: c.var.auth, db: c.var.db, log: c.var.log, clientIp: c.var.clientIp }
}

/**
 * Usuario a quien se atribuye lo que se crea (`created_by`…). desde el copiloto de WhatsApp
 * es el usuario del equipo vinculado a la persona autorizada, o null si no tiene.
 */
export function actorUserId(scope: Pick<Scope, 'auth'>): string | null {
  return scope.auth.copilot ? scope.auth.copilot.userId : scope.auth.userId
}
