import { Hono } from 'hono'
import type { AppDeps } from '../../../context'
import { assistantStepMiddleware } from '../activity-step'
import { type BotEnv, botAuth, turnDeadline } from '../auth'
import { botRouteDrift } from '../route-manifest'
import { testModeMiddleware } from '../test-mode'
import { registerAgendaRoutes } from './appointment-agenda'
import { registerAppointmentRoutes } from './appointments'
import { registerConversationRoutes } from './conversations'
import { registerEmployeeRoutes } from './employee'
import { registerKnowledgeRoutes } from './knowledge'
import { registerLeadRoutes } from './leads'
import { registerPropertyRoutes } from './properties'
import { botRouteContext } from './shared'
import { registerSpamRoutes } from './spam'

/*
 * Bot-gateway `/internal/bot/*` (contrato EXACTO de docs/api/ai-service.md parte B):
 * search-properties · get-lead-context · update-lead · log-conversation · log-property-views ·
 * create-appointment (409 con available_slots) · get-owner-availability · create-escalation
 * (dedup 200) · get-appointments · cancel-appointment · notify-appointment ·
 * get-tenant-config · check-stale-conversations. (`appointment-agenda.ts`):
 * get-free-slots · reschedule-appointment · confirm-attendance; create-appointment valida el cupo.
 * (`employee.ts`): get-property · get-tenant-info · pause-conversation; (`spam.ts`):
 * mark-spam; (`knowledge.ts`): search-knowledge. LISTA BLANCA con
 * lectura/escritura por ruta en `route-manifest.ts` (la API no arranca si falta declarar una).
 * Todo corre con `withTenant` (rol de sistema 'agent', sin usuario) → RLS aplica.
 *
 * Turno (`X-Bot-Turn`, ver messaging/turn-token.ts): con credencial de turno todo lo que toca un
 * lead queda acotado al lead/conversación del turno (`assertTurnLead`, 404 genérico si no) y
 * `search-history` (B.11) solo existe con ella: el modelo nunca elige qué chat leer.
 *
 * Una propiedad que no está `active` nunca se ofrece ni se agenda. search-properties ya
 * filtra en SQL; create-appointment y get-owner-availability responden 409
 * `PROPERTY_NOT_AVAILABLE`; las citas del contexto llevan `property_available`. El estado se lee
 * en cada petición (sin caché).
 *
 * Cada grupo de endpoints registra sus rutas en este router: `properties.ts`, `leads.ts`,
 * `conversations.ts` y `appointments.ts` (ayudantes comunes en `shared.ts`).
 *
 * `turnDeadline` rechaza con 409 `TURN_EXPIRED` toda escritura con un turno vencido (la API
 * ya se rindió y respondió con la contingencia) y `testModeMiddleware` ejecuta los turnos del
 * chat de prueba en una transacción que se deshace (`simulated: true`).
 */

export function botGatewayRoutes(deps: AppDeps) {
  const r = new Hono<BotEnv>()
  r.use(botAuth(deps))
  r.use(turnDeadline(deps))
  // el paso de la herramienta que usa la IA se ve en la Bandeja («buscando propiedades…»).
  r.use(assistantStepMiddleware())
  r.use(testModeMiddleware())
  const ctx = botRouteContext(deps)
  registerPropertyRoutes(r, ctx)
  registerLeadRoutes(r, ctx)
  registerConversationRoutes(r, ctx)
  registerAppointmentRoutes(r, ctx)
  registerAgendaRoutes(r, ctx)
  registerEmployeeRoutes(r, ctx)
  // `marcar_spam` (validado en `messaging/spam/agent.ts`).
  registerSpamRoutes(r, ctx)
  // `buscar_conocimiento` (búsqueda híbrida en los documentos de Conocimiento).
  registerKnowledgeRoutes(r, ctx)
  // lista blanca (route-manifest.ts). Una ruta sin declarar no arranca la API.
  const drift = botRouteDrift(r.routes)
  if (drift.undeclared.length || drift.missing.length) {
    throw new Error(
      `Pasarela del asistente: rutas sin declarar en route-manifest.ts ${JSON.stringify(drift)}`,
    )
  }
  return r
}
