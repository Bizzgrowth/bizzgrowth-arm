import {
  type AssistantResume,
  idParamSchema,
  inboxCountsQuerySchema,
  inboxQuerySchema,
  ok,
  suggestReplyInputSchema,
  takeConversationSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { costlyLimit } from '../../middleware/costly-limit'
import { validate } from '../../middleware/validate'
import { watchPresenceInBackground } from '../inbox-messages/presence'
import { readReceiptInBackground } from '../inbox-messages/read-receipt'
import { respondWithAi } from '../messaging/pipeline/manual-turn'
import { previewResumeTurn } from '../messaging/pipeline/resume'
import { markNotSpam } from './not-spam'
import { sendReopenTemplate } from './reply'
import * as service from './service'
import { suggestReply } from './suggest/service'

/*
 * Bandeja de conversaciones (; contrato `contracts/src/inbox.ts`, permisos en
 * `route-policies.ts`):
 *   /v1/inbox                    GET / (lista por cursor), /counts, /:id (una fila)
 *   /v1/conversations/:id        POST /read, /take, /release, /template, /not-spam,
 *                                /suggest-reply
 * La respuesta humana (`POST /v1/conversations/:id/messages`) vive en `messaging/routes.ts` y
 * valida la ventana con `reply.ts`.
 */
export function inboxRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const now = () => deps.integrations.clock.now()

  r.get('/', validate('query', inboxQuerySchema), async (c) =>
    c.json(ok(await service.listInbox(scopeOf(c), c.req.valid('query'), now()))),
  )

  r.get('/counts', validate('query', inboxCountsQuerySchema), async (c) =>
    c.json(ok(await service.inboxCounts(scopeOf(c), c.req.valid('query')))),
  )

  r.get('/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.getInboxItem(scopeOf(c), c.req.valid('param').id, now()))),
  )

  return r
}

export function inboxConversationRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)
  const now = () => deps.integrations.clock.now()

  r.post('/:id/read', id, async (c) => {
    const out = await service.markRead(scopeOf(c), c.req.valid('param').id)
    // ✓✓ azul en el canal (si la vía lo permite), en segundo plano.
    readReceiptInBackground(deps, c.var.auth.tenant.id, out.conversationId)
    // «escribiendo…» del cliente (Evolution: suscribirse a su presencia, sin mostrarle nada).
    watchPresenceInBackground(deps, c.var.auth.tenant.id, out.conversationId)
    return c.json(ok(out))
  })

  r.post('/:id/take', id, validate('json', takeConversationSchema), async (c) =>
    c.json(
      ok(
        await service.takeConversation(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          now(),
        ),
      ),
    ),
  )

  // con la respuesta va qué hará el Empleado IA con lo que el cliente dejó pendiente (el
  // turno lo encola el outbox con `lead.bot_unpaused`; aquí solo se evalúa para avisar).
  r.post('/:id/release', id, async (c) => {
    const convId = c.req.valid('param').id
    const { item, reactivated } = await service.releaseConversation(scopeOf(c), convId, now())
    const assistantResume: AssistantResume = reactivated
      ? await previewResumeTurn(deps, c.var.auth.tenant.id, convId)
      : { action: 'none', reason: 'answered', hours: null }
    return c.json(ok({ ...item, assistantResume }))
  })

  // «No es spam»: quita la marca y el Empleado IA atiende lo pendiente (como soltar).
  r.post('/:id/not-spam', id, async (c) => {
    const convId = c.req.valid('param').id
    const { item, reactivated } = await markNotSpam(scopeOf(c), convId, now())
    const assistantResume: AssistantResume = reactivated
      ? await previewResumeTurn(deps, c.var.auth.tenant.id, convId)
      : { action: 'none', reason: 'answered', hours: null }
    return c.json(ok({ ...item, assistantResume }))
  })

  // «Responder con IA» tras una falla: vuelve a correr el turno (mismo camino del pipeline).
  r.post('/:id/ai-reply', id, async (c) =>
    c.json(ok(await respondWithAi(deps, scopeOf(c), c.req.valid('param').id))),
  )

  // respuesta sugerida por la IA (borrador para el asesor; nunca se envía sola).
  r.post(
    '/:id/suggest-reply',
    id,
    costlyLimit(deps, 'replySuggest'),
    validate('json', suggestReplyInputSchema),
    async (c) =>
      c.json(
        ok(
          await suggestReply(deps, scopeOf(c), c.req.valid('param').id, c.req.valid('json'), now()),
        ),
      ),
  )

  r.post('/:id/template', id, async (c) =>
    c.json(ok(await sendReopenTemplate(scopeOf(c), c.req.valid('param').id, now())), 201),
  )

  return r
}
