import {
  monitorChatInputSchema,
  monitorChatResetSchema,
  ok,
  processLogQuerySchema,
  testRunQuerySchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { aiQuota } from '../billing/guard'
import { type MonitorChatDeps, monitorChat, resetMonitorChat } from './chat'
import * as service from './service'

/**
 * `/v1/monitor` — solo admin (`monitor:view`), siempre limitado al tenant de la sesión.
 * Chat de prueba con el agente (`/monitor/chat`): mismo agente que WhatsApp, sin enviar nada
 * ni guardar en el CRM (ver chat.ts). Límite: 20 mensajes por minuto y usuario.
 */
export function monitorRoutes(
  deps: service.MonitorDeps & MonitorChatDeps & Pick<AppDeps, 'rateLimiter'>,
) {
  const r = new Hono<AppEnv>()

  r.get('/process-logs', validate('query', processLogQuerySchema), async (c) =>
    c.json(ok(await service.processLogs(scopeOf(c), c.req.valid('query')))),
  )

  r.get('/test-runs', validate('query', testRunQuerySchema), async (c) =>
    c.json(ok(await service.testRuns(scopeOf(c), c.req.valid('query').limit))),
  )

  r.get('/tool-health', async (c) => c.json(ok(await service.toolHealth(deps, scopeOf(c)))))

  r.post(
    '/chat',
    deps.rateLimiter.middleware('monitor-chat', 20, (c) => c.var.auth.userId, 60),
    validate('json', monitorChatInputSchema),
    aiQuota(deps),
    async (c) => c.json(ok(await monitorChat(deps, scopeOf(c), c.req.valid('json')))),
  )

  r.post('/chat/reset', validate('json', monitorChatResetSchema), async (c) =>
    c.json(ok(resetMonitorChat(c.var.auth.tenant.id, c.req.valid('json').phone))),
  )

  return r
}
