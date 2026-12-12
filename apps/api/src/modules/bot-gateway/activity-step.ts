import type { AssistantStep } from '@inmobiliaria/contracts'
import type { MiddlewareHandler } from 'hono'
import { reportAssistantStep } from '../messaging/assistant-activity/activity'
import type { BotEnv } from './auth'
import type { BotRouteKey } from './route-manifest'

/*
 * Paso del Empleado IA en la Bandeja («buscando propiedades…», «revisando la agenda…»).
 * Cada herramienta de la IA llama a la pasarela; si trae el turno firmado (`X-Bot-Turn`, el
 * servicio de IA lo manda en todas), se publica el paso de ESA conversación: en la Bandeja si es
 * un turno real; en el chat de prueba del módulo (solo a quien prueba) si es de prueba. Solo informa: no cambia la respuesta ni espera a la publicación. Las rutas
 * que solo registran (log-conversation, log-property-views) no muestran paso.
 */

const STEP_OF: Partial<Record<BotRouteKey, AssistantStep>> = {
  'POST /search-properties': 'search_properties',
  'POST /get-property': 'search_properties',
  'POST /get-owner-availability': 'check_agenda',
  'POST /get-free-slots': 'check_agenda',
  'GET /get-appointments': 'check_agenda',
  'POST /create-appointment': 'book_appointment',
  'POST /reschedule-appointment': 'book_appointment',
  'PATCH /cancel-appointment': 'update_appointment',
  'POST /confirm-attendance': 'update_appointment',
  'POST /notify-appointment': 'update_appointment',
  'POST /create-escalation': 'escalate',
  'POST /pause-conversation': 'escalate',
  'POST /mark-spam': 'escalate',
  'GET /get-lead-context': 'read_history',
  'POST /search-history': 'read_history',
  'POST /update-lead': 'save_lead',
  'POST /get-tenant-info': 'tenant_info',
  'POST /get-tenant-config': 'tenant_info',
  'POST /search-knowledge': 'tenant_info',
}

/** Paso de una petición a la pasarela (método + último tramo de la ruta), o null. */
export function assistantStepOf(method: string, path: string): AssistantStep | null {
  const key = `${method.toUpperCase()} ${path.slice(path.lastIndexOf('/'))}` as BotRouteKey
  return STEP_OF[key] ?? null
}

export function assistantStepMiddleware(): MiddlewareHandler<BotEnv> {
  return async (c, next) => {
    const turn = c.var.bot.turn
    if (turn) {
      const step = assistantStepOf(c.req.method, c.req.path)
      if (step) reportAssistantStep(turn.tenantId, turn.conversationId, step, turn.mode)
    }
    await next()
  }
}
