import {
  type DashboardChatAnswer,
  type DashboardChatMessage,
  dashboardChatInputSchema,
  dashboardReportsQuerySchema,
  fieldRulesFor,
  ok,
  redactContactRow,
  redactContactText,
  type UserRole,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { costlyLimit } from '../../middleware/costly-limit'
import { validate } from '../../middleware/validate'
import { aiQuota } from '../billing/guard'
import * as chat from './chat'
import { getReports } from './reports'
import { getStats } from './stats'

/**
 * `/v1/dashboard` — estadísticas (`dashboard:read`) y chat IA (`dashboard:chat`, todos los
 * roles; read_only escribe SOLO su historial). Permisos en contracts/route-policies.ts.
 * 20 preguntas por minuto por usuario + cuota diaria de IA del plan por tenant.
 */
/**
 * Minimización para quien ve los contactos enmascarados (read_only, FIELD_POLICY): las
 * respuestas del chat text-to-SQL no tienen nombres de campo fijos, así que se enmascaran las
 * columnas de contacto de cada fila y los teléfonos/correos dentro del texto.
 */
const masksContacts = (role: UserRole) => fieldRulesFor(role, 'dashboard')?.phone === 'mask_phone'

function minimizeAnswer(role: UserRole, a: DashboardChatAnswer): DashboardChatAnswer {
  if (!masksContacts(role)) return a
  return { ...a, response: redactContactText(a.response), rows: a.rows.map(redactContactRow) }
}

function minimizeHistory(role: UserRole, h: { messages: DashboardChatMessage[] }) {
  if (!masksContacts(role)) return h
  return { messages: h.messages.map((m) => ({ ...m, content: redactContactText(m.content) })) }
}

export function dashboardRoutes(
  deps: chat.ChatDeps & Pick<AppDeps, 'rateLimiter' | 'env' | 'data'>,
) {
  const r = new Hono<AppEnv>()
  const chatLimit = deps.rateLimiter.middleware('dashboard-chat', 20, (c) => c.var.auth.userId, 60)

  // SEC-48: varias agregaciones de 12 semanas por petición → límite propio (caché corta).
  r.get('/stats', costlyLimit(deps, 'dashboardStats'), async (c) =>
    c.json(ok(await getStats(scopeOf(c), deps.env.DASHBOARD_STATS_CACHE_SECONDS))),
  )

  // reportes por asesor y período (administrador: todos; asesor: los suyos; solo lectura: totales).
  r.get(
    '/reports',
    costlyLimit(deps, 'dashboardReports'),
    validate('query', dashboardReportsQuerySchema),
    async (c) => c.json(ok(await getReports(scopeOf(c), c.req.valid('query').period))),
  )

  r.post('/chat', chatLimit, validate('json', dashboardChatInputSchema), aiQuota(deps), async (c) =>
    c.json(
      ok(
        minimizeAnswer(
          c.var.auth.role,
          await chat.askDashboard(deps, scopeOf(c), c.req.valid('json')),
        ),
      ),
    ),
  )

  r.get('/chat/history', async (c) =>
    c.json(ok(minimizeHistory(c.var.auth.role, await chat.chatHistory(scopeOf(c))))),
  )

  r.delete('/chat/history', async (c) => c.json(ok(await chat.clearHistory(deps, scopeOf(c)))))

  return r
}
